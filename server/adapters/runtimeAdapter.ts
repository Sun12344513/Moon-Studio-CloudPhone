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
        'QEMU đã sẵn sàng nhưng chưa tìm thấy tệp image Android 15 AOSP (.img/.qcow2) trong thư mục images.',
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

  const args: string[] = [];
  if (options?.biosDir && fs.existsSync(options.biosDir)) {
    args.push('-L', options.biosDir);
  }

  args.push(
    '-name', vm.displayId,
    '-m', String(vm.ramMb),
    '-smp', String(vm.cpuCores),
    '-drive', `file=${imagePath},format=raw,if=virtio,readonly=on`,
  );

  if (fs.existsSync(diskPath)) {
    args.push('-drive', `file=${diskPath},format=qcow2,if=virtio`);
  }

  if (useKvm) {
    // Optional KVM accelerator when host explicitly permits it
    args.push('-accel', 'kvm', '-cpu', 'host');
  } else {
    // Primary NO-KVM compatible software emulation (TCG)
    args.push('-accel', 'tcg,thread=multi', '-cpu', caps.qemuX86Available ? 'max' : 'cortex-a72');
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

  return {
    mode,
    binary: qemuBin,
    args,
    reason: useKvm
      ? 'Chạy QEMU với tăng tốc phần cứng KVM tùy chọn.'
      : 'Chạy QEMU ở chế độ TCG (NO KVM) tương thích đa nền tảng.',
    errorCode: null,
    netdevMode,
  };
}
