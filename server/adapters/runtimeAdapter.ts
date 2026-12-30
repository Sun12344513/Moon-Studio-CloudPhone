import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import type { RuntimeMode, SystemCapabilities, VmInstance } from '../../src/shared/types.js';

export type QemuNetdevMode = 'user-hostfwd' | 'user' | 'none';

export interface QemuLaunchOptions {
  adbPort?: number;
  vncPort?: number;
  netdevMode?: QemuNetdevMode;
  biosDir?: string | null;
  enableVnc?: boolean;
  qmpSocketPath?: string | null;
  serialLogPath?: string | null;
}

export interface QemuLaunchPlan {
  mode: RuntimeMode;
  binary: string | null;
  args: string[];
  reason: string;
  errorCode: string | null;
  netdevMode?: QemuNetdevMode;
}

export function isHostFwdError(stderr: string): boolean {
  return /could not set up host forwarding rule|hostfwd|address already in use|failed to bind|eaddrinuse/i.test(
    stderr,
  );
}

export function isNetdevUserError(stderr: string): boolean {
  return /netdev.*user|slirp|network backend/i.test(stderr);
}

export function isVncPortError(stderr: string): boolean {
  return /failed to start vnc|vnc server|failed to find an available port/i.test(stderr);
}

export function isVncUnsupportedError(stderr: string): boolean {
  return /-vnc:\s*invalid option|vnc.*not supported|vnc support.*disabled/i.test(stderr);
}

export function isQmpError(stderr: string): boolean {
  return /-qmp|qmp.*socket|failed to bind socket|unix:/i.test(stderr);
}

function canBindLocalPort(port: number, host: string): Promise<number | null> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.unref();
    server.once('error', () => {
      resolve(null);
    });
    server.listen({ port, host, exclusive: true }, () => {
      const addr = server.address();
      const boundPort = typeof addr === 'object' && addr ? addr.port : port;
      server.close(() => resolve(boundPort));
    });
  });
}

export async function findAvailableLocalPort(
  preferredPort: number,
  host = '127.0.0.1',
  reserved?: Set<number>,
  maxOffset = 100,
): Promise<number> {
  const start = Math.max(1024, Math.min(65000, Math.floor(preferredPort)));
  for (let offset = 0; offset <= maxOffset; offset++) {
    const candidate = start + offset;
    if (candidate > 65534) break;
    if (reserved?.has(candidate)) continue;
    const bound = await canBindLocalPort(candidate, host);
    if (bound !== null) return bound;
  }
  const ephemeral = await canBindLocalPort(0, host);
  return ephemeral ?? start;
}

export interface AndroidBootArtifacts {
  kernelPath: string | null;
  ramdiskPath: string | null;
  vendorPath: string | null;
  hasBootSector: boolean;
  isIsoOrQcow2: boolean;
}

function findFirstExisting(candidates: string[]): string | null {
  for (const c of candidates) {
    try {
      if (fs.existsSync(c) && fs.statSync(c).isFile() && fs.statSync(c).size > 0) {
        return c;
      }
    } catch {
      // ignore
    }
  }
  return null;
}

function checkHasBootSignature(filePath: string): boolean {
  try {
    const fd = fs.openSync(filePath, 'r');
    try {
      const buf = Buffer.alloc(512);
      const read = fs.readSync(fd, buf, 0, 512, 0);
      if (read < 512) return false;
      if (buf[510] === 0x55 && buf[511] === 0xaa) return true;
      if (buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46) return true;
      return false;
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return false;
  }
}

export function detectAndroidBootArtifacts(imagePath: string): AndroidBootArtifacts {
  const ext = path.extname(imagePath).toLowerCase();
  const isIsoOrQcow2 = ext === '.iso' || ext === '.qcow2';
  const dir = path.dirname(imagePath);

  const searchDirs: string[] = [dir];
  if (ext !== '.iso') {
    try {
      if (fs.existsSync(dir)) {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          if (entry.isDirectory() && /^android-35-/i.test(entry.name)) {
            const sub = path.join(dir, entry.name);
            searchDirs.push(sub);
            for (const inner of fs.readdirSync(sub, { withFileTypes: true })) {
              if (inner.isDirectory()) searchDirs.push(path.join(sub, inner.name));
            }
          }
        }
      }
    } catch {
      // ignore scan failures
    }
  }

  const kernelCandidates: string[] = [];
  const ramdiskCandidates: string[] = [];
  const vendorCandidates: string[] = [];
  for (const d of searchDirs) {
    if (ext === '.iso') {
      // For bootable ISOs (Android-x86/BlissOS), prefer ISO-extracted kernel & initrd.img — never pick Ranchu artifacts
      kernelCandidates.push(path.join(d, 'kernel'), path.join(d, 'android-x86-kernel'));
      ramdiskCandidates.push(path.join(d, 'initrd.img'), path.join(d, 'android-x86-initrd.img'));
    } else {
      kernelCandidates.push(path.join(d, 'kernel-ranchu'), path.join(d, 'kernel-ranchu-64'), path.join(d, 'kernel'));
      ramdiskCandidates.push(path.join(d, 'ramdisk.img'), path.join(d, 'initrd.img'));
      vendorCandidates.push(path.join(d, 'vendor.img'));
    }
  }

  return {
    kernelPath: findFirstExisting(kernelCandidates),
    ramdiskPath: findFirstExisting(ramdiskCandidates),
    vendorPath: findFirstExisting(vendorCandidates),
    hasBootSector: isIsoOrQcow2 ? true : checkHasBootSignature(imagePath),
    isIsoOrQcow2,
  };
}

/**
 * Decoupled QEMU Runtime Adapter.
 * Strictly prioritizes NO-KVM TCG software emulation so Moon Studio CloudPhone
 * can run on VPS, Cloud Containers, PaaS, or personal hosts without /dev/kvm.
 * KVM is treated strictly as an optional accelerator when explicitly available.
 */
export function buildQemuLaunchPlan(
  vm: VmInstance,
  vmRootDir: string,
  caps: SystemCapabilities,
  options?: QemuLaunchOptions,
): QemuLaunchPlan {
  const preferKvm = (process.env.ENABLE_KVM || 'auto').toLowerCase();
  const externalWorkerUrl = process.env.VM_WORKER_URL?.trim();

  if (externalWorkerUrl) {
    return {
      mode: 'external-worker',
      binary: null,
      args: [],
      reason: `Kết nối tới VM Worker bên ngoài: ${externalWorkerUrl}`,
      errorCode: null,
    };
  }

  const hasQemu = caps.qemuX86Available || caps.qemuArmAvailable;
  if (!hasQemu) {
    return {
      mode: 'unavailable',
      binary: null,
      args: [],
      reason:
        'Không tìm thấy trình thực thi QEMU (qemu-system-x86_64 hoặc qemu-system-aarch64) trên môi trường hiện tại.',
      errorCode: 'MS-VM-001',
    };
  }

  if (caps.androidImagesFound.length === 0) {
    return {
      mode: 'unavailable',
      binary: null,
      args: [],
      reason:
        'QEMU đã sẵn sàng nhưng chưa tìm thấy tệp Android image bootable (.iso/.qcow2/.img) trong thư mục images.',
      errorCode: 'MS-VM-001',
    };
  }

  if (!caps.dataDirWritable) {
    return {
      mode: 'unavailable',
      binary: null,
      args: [],
      reason: 'Không có quyền ghi vào thư mục lưu trữ dữ liệu máy ảo (DATA_DIR).',
      errorCode: 'MS-VM-001',
    };
  }

  const imagePath = caps.androidImagesFound[0];
  const qemuBin = caps.qemuX86Available
    ? process.env.QEMU_BIN_X86_64 || 'qemu-system-x86_64'
    : process.env.QEMU_BIN_ARM64 || 'qemu-system-aarch64';

  const useKvm =
    preferKvm !== 'false' &&
    preferKvm !== '0' &&
    preferKvm !== 'tcg' &&
    caps.kvmAvailable;

  const mode: RuntimeMode = useKvm ? 'qemu-kvm' : 'qemu-tcg';
  const diskPath = path.join(vmRootDir, 'userdata.qcow2');
  const netdevMode: QemuNetdevMode = options?.netdevMode || 'user-hostfwd';
  const adbPort = options?.adbPort ?? vm.adbPort ?? 5555;
  const vncPort = options?.vncPort ?? vm.vncPort ?? 5900;
  const vncDisplay = Math.max(0, vncPort - 5900);
  const artifacts = detectAndroidBootArtifacts(imagePath);
  const imgExt = path.extname(imagePath).toLowerCase();
  const isIsoDirectBoot = imgExt === '.iso' && Boolean(artifacts.kernelPath && artifacts.ramdiskPath);
  const driveFormat = imgExt === '.qcow2' ? 'qcow2' : 'raw';
  let effectiveRamMb = vm.ramMb;
  if (caps.totalRamMb > 0 && caps.totalRamMb <= 4096 && caps.freeRamMb > 0 && vm.ramMb > 1024) {
    const safeCap = Math.max(1024, Math.floor((caps.freeRamMb - 768) / 128) * 128);
    if (safeCap < effectiveRamMb) {
      effectiveRamMb = safeCap;
    }
  }

  const args: string[] = [];
  if (options?.biosDir && fs.existsSync(options.biosDir)) {
    args.push('-L', options.biosDir);
  }

  args.push(
    '-name', vm.displayId,
    '-m', String(effectiveRamMb),
    '-smp', String(vm.cpuCores),
  );

  if (imgExt === '.iso') {
    args.push('-cdrom', imagePath);
    if (!isIsoDirectBoot) {
      args.push('-boot', 'd');
    }
  } else {
    args.push('-drive', `file=${imagePath},format=${driveFormat},if=virtio,readonly=on`);
  }

  if (artifacts.vendorPath && imgExt !== '.iso') {
    args.push('-drive', `file=${artifacts.vendorPath},format=raw,if=virtio,readonly=on`);
  }

  if (fs.existsSync(diskPath)) {
    args.push('-drive', `file=${diskPath},format=qcow2,if=virtio`);
  }

  if (isIsoDirectBoot && artifacts.kernelPath && artifacts.ramdiskPath) {
    if (caps.qemuX86Available) {
      args.push('-machine', 'q35');
    }
    const isInitialLandscape = vm.sensors?.rotation === 'landscape';
    const rawXres = Number(process.env.ANDROID_X86_XRES);
    const rawYres = Number(process.env.ANDROID_X86_YRES);
    const rawDpi = Number(process.env.ANDROID_X86_DPI);
    const phoneXres = Number.isFinite(rawXres) && rawXres >= 320 && rawXres <= 2560
      ? Math.round(rawXres)
      : isInitialLandscape
        ? 960
        : 540;
    const phoneYres = Number.isFinite(rawYres) && rawYres >= 320 && rawYres <= 2560
      ? Math.round(rawYres)
      : isInitialLandscape
        ? 540
        : 960;
    const phoneDpi = Number.isFinite(rawDpi) && rawDpi >= 120 && rawDpi <= 480
      ? Math.round(rawDpi)
      : 240;

    // Boot Android-x86 directly at a native 9:16 portrait smartphone resolution (540x960, 32-bit, DPI=240)
    // using virtio-vga KMS instead of VESA (SeaBIOS VBE ignores portrait modes and falls back to 1280x960 4:3).
    // SETUPWIZARD=0 sets ro.setupwizard.mode=DISABLED so Android-x86 boots straight to Launcher3.
    const ax86VgaOverride = process.env.ANDROID_X86_VGA?.trim();
    const defaultAppend =
      ax86VgaOverride === 'std'
        ? `root=/dev/ram0 androidboot.selinux=permissive androidboot.hardware=android_x86_64 SRC= DATA= SETUPWIZARD=0 nomodeset xforcevesa UVESA_MODE=800x600 video=800x600-32 DPI=${phoneDpi} consoleblank=0 console=ttyS0,115200n8 console=tty0`
        : `root=/dev/ram0 androidboot.selinux=permissive androidboot.hardware=android_x86_64 SRC= DATA= SETUPWIZARD=0 video=${phoneXres}x${phoneYres}-32 DPI=${phoneDpi} consoleblank=0 console=ttyS0,115200n8 console=tty0`;
    const ax86Append = process.env.ANDROID_X86_APPEND?.trim() || defaultAppend;
    args.push(
      '-no-reboot',
      '-device', 'virtio-rng-pci',
      '-device', 'virtio-keyboard-pci',
      '-device', 'virtio-tablet-pci',
      '-kernel', artifacts.kernelPath,
      '-initrd', artifacts.ramdiskPath,
      // Direct boot Android-x86 / BlissOS ISO: bypasses SeaBIOS disk errors and GRUB menu completely
      '-append', ax86Append,
    );
  } else if (artifacts.kernelPath && artifacts.ramdiskPath) {
    if (caps.qemuX86Available) {
      args.push('-machine', 'q35');
    }
    args.push(
      '-no-reboot',
      '-device', 'virtio-rng-pci',
      '-kernel', artifacts.kernelPath,
      '-initrd', artifacts.ramdiskPath,
      // Linux uses the LAST console= as /dev/console — keep tty0 last so VGA shows real boot output while serial also logs to kernel-serial.log
      '-append', 'console=ttyS0,115200n8 console=tty0 earlyprintk=ttyS0,115200 nokaslr androidboot.hardware=ranchu androidboot.selinux=permissive androidboot.console=ttyS0',
    );
  }

  if (options?.serialLogPath) {
    args.push('-serial', `file:${options.serialLogPath}`);
  }

  if (useKvm) {
    args.push('-accel', 'kvm', '-cpu', 'host');
  } else {
    args.push('-accel', 'tcg,thread=multi,tb-size=256', '-cpu', caps.qemuX86Available ? 'max' : 'cortex-a72');
  }

  if (caps.qemuX86Available) {
    const ax86VgaOverride = process.env.ANDROID_X86_VGA?.trim();
    if (isIsoDirectBoot && !ax86VgaOverride) {
      const isInitialLandscape = vm.sensors?.rotation === 'landscape';
      const rawXres = Number(process.env.ANDROID_X86_XRES);
      const rawYres = Number(process.env.ANDROID_X86_YRES);
      const phoneXres = Number.isFinite(rawXres) && rawXres >= 320 && rawXres <= 2560
        ? Math.round(rawXres)
        : isInitialLandscape
          ? 960
          : 540;
      const phoneYres = Number.isFinite(rawYres) && rawYres >= 320 && rawYres <= 2560
        ? Math.round(rawYres)
        : isInitialLandscape
          ? 540
          : 960;
      args.push('-vga', 'none', '-device', `virtio-vga,xres=${phoneXres},yres=${phoneYres},edid=on`);
    } else {
      args.push('-vga', isIsoDirectBoot ? (ax86VgaOverride || 'std') : 'virtio');
    }
  } else {
    args.push('-device', 'virtio-gpu-pci');
  }

  args.push('-display', 'none');
  if (options?.enableVnc !== false) {
    args.push('-vnc', `127.0.0.1:${vncDisplay}`);
  }
  if (options?.qmpSocketPath) {
    args.push('-qmp', `unix:${options.qmpSocketPath},server=on,wait=off`);
  }

  if (netdevMode === 'user-hostfwd') {
    args.push(
      '-netdev', `user,id=net0,hostfwd=tcp:127.0.0.1:${adbPort}-:5555`,
      '-device', 'virtio-net-pci,netdev=net0',
    );
  } else if (netdevMode === 'user') {
    args.push(
      '-netdev', 'user,id=net0',
      '-device', 'virtio-net-pci,netdev=net0',
    );
  } else {
    args.push('-nic', 'none');
  }

  let reason = useKvm
    ? 'Chạy QEMU với tăng tốc phần cứng KVM tùy chọn.'
    : 'Chạy QEMU ở chế độ TCG (NO KVM) tương thích đa nền tảng.';
  if (isIsoDirectBoot) {
    reason += ' Khởi động trực tiếp kernel/initrd từ ISO Android-x86 (bỏ qua SeaBIOS & GRUB).';
  } else if (!artifacts.isIsoOrQcow2 && !artifacts.hasBootSector && (!artifacts.kernelPath || !artifacts.ramdiskPath)) {
    reason +=
      ' Lưu ý: tệp image raw này thiếu bootloader và thiếu kernel-ranchu/ramdisk.img đi kèm — SeaBIOS có thể dừng ở "Booting from Hard Disk...". Hãy dùng image bootable (.iso/.qcow2 Android-x86/BlissOS) hoặc đặt đầy đủ kernel-ranchu + ramdisk.img cùng thư mục image.';
  } else if (artifacts.kernelPath && path.basename(artifacts.kernelPath).includes('ranchu')) {
    reason +=
      ' Lưu ý: Android 15 SDK image (kernel-ranchu) được Google thiết kế cho binary Android Emulator tùy biến (goldfish/ranchu pipes, super partition, SwiftShader GPU). Nếu QEMU thuần dừng sau bước "Booting the kernel", hãy xem kernel-serial.log hoặc dùng image bootable Android-x86/BlissOS (.iso/.qcow2) / VM_WORKER_URL.';
  }

  return {
    mode,
    binary: qemuBin,
    args,
    reason,
    errorCode: null,
    netdevMode,
  };
}
