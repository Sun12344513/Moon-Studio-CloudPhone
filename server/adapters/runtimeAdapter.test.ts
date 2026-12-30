import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {
  buildQemuLaunchPlan,
  detectAndroidBootArtifacts,
  findAvailableLocalPort,
  isHostFwdError,
  isNetdevUserError,
  isVncPortError,
  isVncUnsupportedError,
} from './runtimeAdapter';
import type { SystemCapabilities, VmInstance } from '../../src/shared/types';

function makeVm(overrides: Partial<VmInstance> = {}): VmInstance {
  return {
    id: 'vm-internal-uuid-123',
    displayId: '#MS-AB12CD',
    ownerId: 'user-1',
    ownerUsername: 'tester',
    name: 'Pixel Test',
    androidVersion: '15 (AOSP)',
    deviceProfile: 'Google Pixel-style',
    imageSourceLabel: 'AOSP Android 15',
    cpuCores: 2,
    ramMb: 2048,
    diskGb: 16,
    status: 'stopped',
    autoRestart: true,
    adbPort: 5556,
    vncPort: 5901,
    wsStreamPath: '/ws',
    pid: null,
    startedAt: null,
    uptimeSeconds: 0,
    lastError: null,
    lastErrorCode: null,
    cpuUsagePercent: null,
    ramUsageMb: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    rootPolicy: {
      mode: 'off',
      supportedByImage: false,
      supportNote: '',
      apps: [],
      history: [],
    },
    autoInstallApk: true,
    storageUsedBytes: 0,
    runtimeMode: 'unavailable',
    runtimeNotice: null,
    sensors: {
      rotation: 'portrait',
      accelX: 0,
      accelY: 9.81,
      accelZ: 0,
      orientationAzimuth: 0,
      orientationPitch: 0,
      orientationRoll: 0,
      lastShakeAt: null,
      lastVibrateAt: null,
    },
    ...overrides,
  };
}

function makeCaps(overrides: Partial<SystemCapabilities> = {}): SystemCapabilities {
  return {
    platform: 'linux',
    arch: 'x64',
    hostname: 'test-host',
    nodeVersion: '22.0.0',
    npmVersion: '10.0.0',
    bunVersion: null,
    dockerAvailable: false,
    dockerRunning: false,
    cpuCores: 4,
    totalRamMb: 8192,
    freeRamMb: 4096,
    diskFreeMb: 40960,
    diskTotalMb: 81920,
    hostUptimeSeconds: 1000,
    kvmAvailable: false,
    tcgAvailable: true,
    qemuX86Available: true,
    qemuArmAvailable: false,
    adbAvailable: true,
    scrcpyAvailable: false,
    backgroundProcessAllowed: true,
    externalWorkerConfigured: false,
    dataDirWritable: true,
    androidImagesFound: ['/data/images/android15-aosp.img'],
    recommendedRuntimeMode: 'qemu-tcg',
    deployMethodDetected: 'native-node',
    firebaseConfigured: false,
    googleOauthConfigured: false,
    smtpConfigured: false,
    webPushConfigured: false,
    supportEmail: 'support@example.com',
    adminEmail: 'admin@example.com',
    adminClaimed: false,
    adminEnvPasscodeSet: false,
    dataDir: './data',
    appVersion: '2.0.0',
    checkedAt: '2026-01-01T00:00:00.000Z',
    checks: [],
    notes: [],
    ...overrides,
  };
}

test('buildQemuLaunchPlan prioritizes NO-KVM TCG software emulation by default', () => {
  const prevKvm = process.env.ENABLE_KVM;
  const prevWorker = process.env.VM_WORKER_URL;
  delete process.env.ENABLE_KVM;
  delete process.env.VM_WORKER_URL;
  try {
    const plan = buildQemuLaunchPlan(makeVm(), '/tmp/vm-test', makeCaps({ kvmAvailable: false }));
    assert.equal(plan.mode, 'qemu-tcg');
    assert.equal(plan.errorCode, null);
    assert.equal(plan.binary, 'qemu-system-x86_64');
    assert.equal(plan.args.includes('tcg,thread=multi,tb-size=256'), true);
    assert.equal(plan.args.includes('#MS-AB12CD'), true);
  } finally {
    if (prevKvm !== undefined) process.env.ENABLE_KVM = prevKvm;
    if (prevWorker !== undefined) process.env.VM_WORKER_URL = prevWorker;
  }
});

test('buildQemuLaunchPlan uses KVM only as an optional accelerator when host supports it', () => {
  const prevKvm = process.env.ENABLE_KVM;
  const prevWorker = process.env.VM_WORKER_URL;
  process.env.ENABLE_KVM = 'auto';
  delete process.env.VM_WORKER_URL;
  try {
    const kvmPlan = buildQemuLaunchPlan(makeVm(), '/tmp/vm-test', makeCaps({ kvmAvailable: true }));
    assert.equal(kvmPlan.mode, 'qemu-kvm');
    assert.equal(kvmPlan.args.includes('kvm'), true);

    process.env.ENABLE_KVM = 'tcg';
    const forcedTcg = buildQemuLaunchPlan(makeVm(), '/tmp/vm-test', makeCaps({ kvmAvailable: true }));
    assert.equal(forcedTcg.mode, 'qemu-tcg');
    assert.equal(forcedTcg.args.includes('tcg,thread=multi,tb-size=256'), true);
  } finally {
    if (prevKvm !== undefined) process.env.ENABLE_KVM = prevKvm;
    else delete process.env.ENABLE_KVM;
    if (prevWorker !== undefined) process.env.VM_WORKER_URL = prevWorker;
  }
});

test('buildQemuLaunchPlan selects external-worker when VM_WORKER_URL is configured', () => {
  const prevWorker = process.env.VM_WORKER_URL;
  process.env.VM_WORKER_URL = 'https://worker.example.internal';
  try {
    const plan = buildQemuLaunchPlan(makeVm(), '/tmp/vm-test', makeCaps({ qemuX86Available: false }));
    assert.equal(plan.mode, 'external-worker');
    assert.equal(plan.errorCode, null);
    assert.equal(plan.binary, null);
  } finally {
    if (prevWorker !== undefined) process.env.VM_WORKER_URL = prevWorker;
    else delete process.env.VM_WORKER_URL;
  }
});

test('buildQemuLaunchPlan reports MS-VM-001 honestly when QEMU is missing (never blames KVM)', () => {
  const prevWorker = process.env.VM_WORKER_URL;
  delete process.env.VM_WORKER_URL;
  try {
    const plan = buildQemuLaunchPlan(
      makeVm(),
      '/tmp/vm-test',
      makeCaps({ qemuX86Available: false, qemuArmAvailable: false, kvmAvailable: false }),
    );
    assert.equal(plan.mode, 'unavailable');
    assert.equal(plan.errorCode, 'MS-VM-001');
    assert.equal(plan.reason.toLowerCase().includes('kvm'), false);
    assert.equal(plan.reason.includes('QEMU'), true);
  } finally {
    if (prevWorker !== undefined) process.env.VM_WORKER_URL = prevWorker;
  }
});

test('buildQemuLaunchPlan reports MS-VM-001 honestly when Android 15 image is missing', () => {
  const prevWorker = process.env.VM_WORKER_URL;
  delete process.env.VM_WORKER_URL;
  try {
    const plan = buildQemuLaunchPlan(
      makeVm(),
      '/tmp/vm-test',
      makeCaps({ androidImagesFound: [] }),
    );
    assert.equal(plan.mode, 'unavailable');
    assert.equal(plan.errorCode, 'MS-VM-001');
    assert.equal(plan.reason.includes('image'), true);
  } finally {
    if (prevWorker !== undefined) process.env.VM_WORKER_URL = prevWorker;
  }
});

test('buildQemuLaunchPlan supports netdev user (no hostfwd), none, custom ports, and biosDir -L', () => {
  const prevWorker = process.env.VM_WORKER_URL;
  delete process.env.VM_WORKER_URL;
  const tmpBios = fs.mkdtempSync(path.join(os.tmpdir(), 'moon-bios-'));
  try {
    const userNoFwd = buildQemuLaunchPlan(makeVm(), '/tmp/vm-test', makeCaps(), {
      netdevMode: 'user',
      adbPort: 15556,
      vncPort: 5912,
      biosDir: tmpBios,
    });
    assert.equal(userNoFwd.netdevMode, 'user');
    assert.equal(userNoFwd.args.includes('-L'), true);
    assert.equal(userNoFwd.args.includes(tmpBios), true);
    assert.equal(userNoFwd.args.includes('127.0.0.1:12'), true);
    assert.equal(userNoFwd.args.includes('user,id=net0'), true);
    assert.equal(userNoFwd.args.some((a) => a.includes('hostfwd')), false);

    const nonePlan = buildQemuLaunchPlan(makeVm(), '/tmp/vm-test', makeCaps(), {
      netdevMode: 'none',
      enableVnc: false,
    });
    assert.equal(nonePlan.netdevMode, 'none');
    assert.equal(nonePlan.args.includes('-nic'), true);
    assert.equal(nonePlan.args.includes('none'), true);
    assert.equal(nonePlan.args.includes('-netdev'), false);
    assert.equal(nonePlan.args.includes('-vnc'), false);

    const fwdPlan = buildQemuLaunchPlan(makeVm(), '/tmp/vm-test', makeCaps(), {
      netdevMode: 'user-hostfwd',
      adbPort: 15558,
    });
    assert.equal(
      fwdPlan.args.includes('user,id=net0,hostfwd=tcp:127.0.0.1:15558-:5555'),
      true,
    );
  } finally {
    fs.rmSync(tmpBios, { recursive: true, force: true });
    if (prevWorker !== undefined) process.env.VM_WORKER_URL = prevWorker;
  }
});

test('error classifiers accurately match hostfwd, netdev user, and VNC bind failures', () => {
  assert.equal(
    isHostFwdError(
      "qemu-system-x86_64: -netdev user,id=net0,hostfwd=tcp:127.0.0.1:5556-:5555: Could not set up host forwarding rule 'tcp:127.0.0.1:5556-:5555'",
    ),
    true,
  );
  assert.equal(isHostFwdError('Address already in use'), true);
  assert.equal(isHostFwdError('Could not load BIOS image'), false);

  assert.equal(isNetdevUserError('network backend \'user\' is not compiled into this binary'), true);
  assert.equal(isNetdevUserError('slirp failed to initialize'), true);
  assert.equal(isNetdevUserError('Could not set up host forwarding rule'), false);

  assert.equal(isVncPortError('qemu-system-x86_64: Failed to start VNC server: Failed to find an available port'), true);
  assert.equal(isVncPortError('Could not set up host forwarding rule'), false);

  assert.equal(isVncUnsupportedError('qemu-system-x86_64: -vnc: invalid option'), true);
  assert.equal(isVncUnsupportedError('Could not set up host forwarding rule'), false);
});

test('findAvailableLocalPort skips an actively occupied 127.0.0.1 TCP port', async () => {
  const blocker = net.createServer();
  await new Promise<void>((resolve) => blocker.listen(0, '127.0.0.1', resolve));
  const addr = blocker.address();
  assert.ok(addr && typeof addr === 'object');
  const occupiedPort = addr.port;
  try {
    const picked = await findAvailableLocalPort(occupiedPort, '127.0.0.1', undefined, 25);
    assert.notEqual(picked, occupiedPort);
    assert.ok(picked > occupiedPort && picked <= occupiedPort + 25);

    const reservedPicked = await findAvailableLocalPort(picked, '127.0.0.1', new Set([picked]), 25);
    assert.notEqual(reservedPicked, picked);
  } finally {
    await new Promise<void>((resolve) => blocker.close(() => resolve()));
  }
});

test('detectAndroidBootArtifacts and buildQemuLaunchPlan wire -kernel/-initrd and warn when raw image lacks bootloader', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moon-boot-'));
  const imgPath = path.join(tmpDir, 'android-15-system.img');
  fs.writeFileSync(imgPath, Buffer.alloc(4096, 0));

  try {
    const rawOnlyArtifacts = detectAndroidBootArtifacts(imgPath);
    assert.equal(rawOnlyArtifacts.hasBootSector, false);
    assert.equal(rawOnlyArtifacts.kernelPath, null);
    const rawPlan = buildQemuLaunchPlan(makeVm(), tmpDir, makeCaps({ androidImagesFound: [imgPath] }));
    assert.equal(rawPlan.args.includes('-kernel'), false);
    assert.ok(rawPlan.reason.includes('SeaBIOS'));

    const kernelPath = path.join(tmpDir, 'kernel-ranchu');
    const ramdiskPath = path.join(tmpDir, 'ramdisk.img');
    const vendorPath = path.join(tmpDir, 'vendor.img');
    fs.writeFileSync(kernelPath, Buffer.from('kernel-stub'));
    fs.writeFileSync(ramdiskPath, Buffer.from('ramdisk-stub'));
    fs.writeFileSync(vendorPath, Buffer.from('vendor-stub'));

    const withKernel = detectAndroidBootArtifacts(imgPath);
    assert.equal(withKernel.kernelPath, kernelPath);
    assert.equal(withKernel.ramdiskPath, ramdiskPath);
    assert.equal(withKernel.vendorPath, vendorPath);

    const serialLog = path.join(tmpDir, 'kernel-serial.log');
    const bootPlan = buildQemuLaunchPlan(makeVm(), tmpDir, makeCaps({ androidImagesFound: [imgPath] }), {
      serialLogPath: serialLog,
    });
    assert.equal(bootPlan.args.includes('-machine'), true);
    assert.equal(bootPlan.args.includes('q35'), true);
    assert.equal(bootPlan.args.includes('-kernel'), true);
    assert.equal(bootPlan.args.includes(kernelPath), true);
    assert.equal(bootPlan.args.includes('-initrd'), true);
    assert.equal(bootPlan.args.includes(ramdiskPath), true);
    assert.equal(bootPlan.args.includes('-append'), true);
    assert.equal(bootPlan.args.includes('-no-reboot'), true);
    assert.equal(bootPlan.args.includes('virtio-rng-pci'), true);
    assert.equal(bootPlan.args.some((a) => a.includes('console=ttyS0,115200n8 console=tty0')), true);
    assert.equal(bootPlan.args.some((a) => a.includes('nokaslr')), true);
    assert.equal(bootPlan.args.includes('-vga'), true);
    assert.equal(bootPlan.args.includes('virtio'), true);
    assert.equal(bootPlan.args.includes('-serial'), true);
    assert.equal(bootPlan.args.includes(`file:${serialLog}`), true);
    assert.equal(bootPlan.args.some((a) => a.includes(vendorPath)), true);
    assert.equal(bootPlan.reason.includes('SeaBIOS'), false);
    assert.equal(bootPlan.reason.includes('Android Emulator'), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('buildQemuLaunchPlan boots Android-x86 ISO directly in native portrait smartphone resolution via virtio-vga (never mixes Ranchu)', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moon-ax86-'));
  const isoPath = path.join(tmpDir, 'android-x86_64-9.0-r2.iso');
  const kernelPath = path.join(tmpDir, 'kernel');
  const initrdPath = path.join(tmpDir, 'initrd.img');
  const ranchuKernel = path.join(tmpDir, 'kernel-ranchu');
  const ranchuVendor = path.join(tmpDir, 'vendor.img');
  fs.writeFileSync(isoPath, Buffer.alloc(4096, 0));
  fs.writeFileSync(kernelPath, Buffer.from('ax86-kernel'));
  fs.writeFileSync(initrdPath, Buffer.from('ax86-initrd'));
  fs.writeFileSync(ranchuKernel, Buffer.from('ranchu-kernel'));
  fs.writeFileSync(ranchuVendor, Buffer.from('ranchu-vendor'));

  const prevVga = process.env.ANDROID_X86_VGA;
  const prevAppend = process.env.ANDROID_X86_APPEND;
  delete process.env.ANDROID_X86_VGA;
  delete process.env.ANDROID_X86_APPEND;

  try {
    const artifacts = detectAndroidBootArtifacts(isoPath);
    assert.equal(artifacts.kernelPath, kernelPath);
    assert.equal(artifacts.ramdiskPath, initrdPath);
    assert.equal(artifacts.vendorPath, null);

    const plan = buildQemuLaunchPlan(makeVm(), tmpDir, makeCaps({ androidImagesFound: [isoPath] }));
    assert.equal(plan.args.includes('-cdrom'), true);
    assert.equal(plan.args.includes(isoPath), true);
    assert.equal(plan.args.includes('-boot'), false);
    assert.equal(plan.args.includes('-kernel'), true);
    assert.equal(plan.args.includes(kernelPath), true);
    assert.equal(plan.args.includes('-initrd'), true);
    assert.equal(plan.args.includes(initrdPath), true);
    assert.equal(plan.args.includes('virtio-keyboard-pci'), true);
    assert.equal(plan.args.includes('virtio-tablet-pci'), true);
    assert.equal(plan.args.includes('virtio-vga,xres=540,yres=960,edid=on'), true);
    const appendIdx = plan.args.indexOf('-append');
    assert.ok(appendIdx >= 0);
    const appendStr = plan.args[appendIdx + 1];
    assert.equal(appendStr.includes('androidboot.hardware=android_x86_64'), true);
    assert.equal(appendStr.includes('SETUPWIZARD=0'), true);
    assert.equal(appendStr.includes('video=540x960-32'), true);
    assert.equal(appendStr.includes('DPI=240'), true);
    assert.equal(appendStr.includes('consoleblank=0'), true);
    assert.equal(appendStr.includes('nomodeset'), false);
    assert.equal(appendStr.includes('800x600'), false);
    assert.equal(appendStr.includes('vga=788'), false);
    assert.equal(appendStr.includes('HWACCEL=0'), false);
    assert.equal(plan.args.some((a) => a.includes('ranchu')), false);
    assert.equal(plan.args.some((a) => a.includes(ranchuVendor)), false);
    assert.equal(plan.reason.includes('bỏ qua SeaBIOS & GRUB'), true);

    const landPlan = buildQemuLaunchPlan(
      makeVm({
        sensors: {
          rotation: 'landscape',
          accelX: 0,
          accelY: 9.81,
          accelZ: 0,
          orientationAzimuth: 0,
          orientationPitch: 0,
          orientationRoll: 0,
          lastShakeAt: null,
          lastVibrateAt: null,
        },
      }),
      tmpDir,
      makeCaps({ androidImagesFound: [isoPath] }),
    );
    assert.equal(landPlan.args.includes('virtio-vga,xres=960,yres=540,edid=on'), true);
    assert.equal(landPlan.args[landPlan.args.indexOf('-append') + 1].includes('video=960x540-32'), true);

    process.env.ANDROID_X86_VGA = 'virtio';
    process.env.ANDROID_X86_APPEND = 'root=/dev/ram0 androidboot.hardware=android_x86_64 video=1280x720-32';
    const overridePlan = buildQemuLaunchPlan(makeVm(), tmpDir, makeCaps({ androidImagesFound: [isoPath] }));
    const vgaIdx = overridePlan.args.indexOf('-vga');
    assert.equal(overridePlan.args[vgaIdx + 1], 'virtio');
    const ovAppendIdx = overridePlan.args.indexOf('-append');
    assert.equal(overridePlan.args[ovAppendIdx + 1], process.env.ANDROID_X86_APPEND);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    if (prevVga !== undefined) process.env.ANDROID_X86_VGA = prevVga;
    else delete process.env.ANDROID_X86_VGA;
    if (prevAppend !== undefined) process.env.ANDROID_X86_APPEND = prevAppend;
    else delete process.env.ANDROID_X86_APPEND;
  }
});

test('buildQemuLaunchPlan clamps -m safely in tight <=4GB containers while keeping full RAM on larger hosts', () => {
  const tightPlan = buildQemuLaunchPlan(
    makeVm({ ramMb: 2048 }),
    '/tmp/vm-tight',
    makeCaps({ totalRamMb: 4096, freeRamMb: 2000 }),
  );
  const tightMIdx = tightPlan.args.indexOf('-m');
  assert.ok(tightMIdx >= 0);
  const tightRam = Number(tightPlan.args[tightMIdx + 1]);
  assert.ok(tightRam >= 1024 && tightRam <= 1280, `Expected clamped RAM in 1024..1280, got ${tightRam}`);

  const spaciousPlan = buildQemuLaunchPlan(
    makeVm({ ramMb: 2048 }),
    '/tmp/vm-spacious',
    makeCaps({ totalRamMb: 8192, freeRamMb: 4096 }),
  );
  const spaciousMIdx = spaciousPlan.args.indexOf('-m');
  assert.equal(spaciousPlan.args[spaciousMIdx + 1], '2048');
});
