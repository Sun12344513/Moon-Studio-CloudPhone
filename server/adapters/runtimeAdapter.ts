import fs from 'node:fs';
import path from 'node:path';
import type { RuntimeMode, SystemCapabilities, VmInstance } from '../../src/shared/types.js';

export interface QemuLaunchPlan {
  mode: RuntimeMode;
  binary: string | null;
  args: string[];
  reason: string;
  errorCode: string | null;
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

  const args: string[] = [
    '-name', vm.displayId,
    '-m', String(vm.ramMb),
    '-smp', String(vm.cpuCores),
    '-drive', `file=${imagePath},format=raw,if=virtio,readonly=on`,
  ];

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

  args.push(
    '-display', 'none',
    '-vnc', `127.0.0.1:${(vm.vncPort || 5900) - 5900}`,
    '-netdev', `user,id=net0,hostfwd=tcp:127.0.0.1:${vm.adbPort || 5555}-:5555`,
    '-device', 'virtio-net-pci,netdev=net0',
  );

  return {
    mode,
    binary: qemuBin,
    args,
    reason: useKvm
      ? 'Chạy QEMU với tăng tốc phần cứng KVM tùy chọn.'
      : 'Chạy QEMU ở chế độ TCG (NO KVM) tương thích đa nền tảng.',
    errorCode: null,
  };
}
