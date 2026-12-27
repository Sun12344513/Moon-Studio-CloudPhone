import test from 'node:test';
import assert from 'node:assert/strict';
import { buildQemuLaunchPlan } from './runtimeAdapter';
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
    assert.equal(plan.args.includes('tcg,thread=multi'), true);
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
    assert.equal(forcedTcg.args.includes('tcg,thread=multi'), true);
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
