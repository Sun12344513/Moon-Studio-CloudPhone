import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { isLikelyValidDiskImageFile } from './hostProbe.js';
import {
  ORDERED_SETUP_STEP_DEFS,
  computeSetupProgressPercent,
  createInitialSetupSteps,
  isSafeDownloadUrl,
  parseOfficialAndroid15Manifest,
  qemuInstaller,
  resolveDefaultStaticQemuSource,
  sanitizeSetupStateForRole,
  shouldAutoDownloadAndroidImage,
  tryCopyPreloadedImages,
  verifySha1IfProvided,
  verifySha256IfProvided,
} from './qemuInstaller.js';

test('isSafeDownloadUrl allows HTTPS public hosts and blocks HTTP, loopback, RFC1918, and metadata URLs', () => {
  assert.equal(isSafeDownloadUrl('https://github.com/example/qemu/releases/download/v1/qemu.tar.xz'), true);
  assert.equal(isSafeDownloadUrl('https://dl.google.com/android/image.zip'), true);
  assert.equal(isSafeDownloadUrl('http://github.com/example/qemu.tar.xz'), false);
  assert.equal(isSafeDownloadUrl('https://127.0.0.1/image.img'), false);
  assert.equal(isSafeDownloadUrl('https://192.168.1.50/image.img'), false);
  assert.equal(isSafeDownloadUrl('https://169.254.169.254/latest/meta-data'), false);
  assert.equal(isSafeDownloadUrl('file:///etc/passwd'), false);
});

test('verifySha256IfProvided verifies exact SHA-256 checksums and rejects mismatches/bad format', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moon-sha-'));
  const file = path.join(tmpDir, 'sample.bin');
  const content = Buffer.from('moon-studio-cloudphone-checksum-test');
  fs.writeFileSync(file, content);
  const expected = crypto.createHash('sha256').update(content).digest('hex');

  try {
    const noCheck = await verifySha256IfProvided(file, undefined);
    assert.equal(noCheck.ok, true);
    assert.equal(noCheck.actual, expected);

    const match = await verifySha256IfProvided(file, expected);
    assert.equal(match.ok, true);

    const mismatch = await verifySha256IfProvided(file, '0'.repeat(64));
    assert.equal(mismatch.ok, false);
    assert.ok(mismatch.error?.includes('SHA-256'));

    const invalid = await verifySha256IfProvided(file, 'not-a-sha');
    assert.equal(invalid.ok, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('isLikelyValidDiskImageFile rejects empty, tiny, or HTML error files and accepts binary >= 1MB', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moon-img-'));
  try {
    const emptyFile = path.join(tmpDir, 'empty.img');
    fs.writeFileSync(emptyFile, Buffer.alloc(0));
    assert.equal(isLikelyValidDiskImageFile(emptyFile), false);

    const htmlFile = path.join(tmpDir, 'bad.img');
    const htmlBuf = Buffer.concat([Buffer.from('<!DOCTYPE html><html>error</html>'), Buffer.alloc(2 * 1024 * 1024)]);
    fs.writeFileSync(htmlFile, htmlBuf);
    assert.equal(isLikelyValidDiskImageFile(htmlFile), false);

    const goodFile = path.join(tmpDir, 'good.img');
    const goodBuf = Buffer.alloc(2 * 1024 * 1024, 0xaa);
    fs.writeFileSync(goodFile, goodBuf);
    assert.equal(isLikelyValidDiskImageFile(goodFile), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('qemuInstaller exposes valid state shape and locks duplicate concurrent startSetup calls', async () => {
  const prevAuto = process.env.AUTO_DOWNLOAD_ANDROID_IMAGE;
  process.env.AUTO_DOWNLOAD_ANDROID_IMAGE = 'false';
  try {
    const s1 = qemuInstaller.startSetup({ downloadOfficialImage: false });
    const s2 = qemuInstaller.startSetup({ downloadOfficialImage: false });
    assert.equal(s1.running, true);
    assert.equal(s2.running, true);
    assert.equal(s1.startedAt, s2.startedAt);
    await new Promise((r) => setTimeout(r, 1200));
    const after = qemuInstaller.getState();
    assert.ok(
      [
        'Checking Environment',
        'Checking Docker',
        'Checking QEMU',
        'Downloading QEMU',
        'Installing QEMU',
        'Verifying QEMU',
        'Downloading Android Image',
        'Downloading Android 15 Image',
        'Configuring Runtime',
        'Waiting for Android Image',
        'Ready',
        'Installation Failed',
      ].includes(after.phase),
    );
    assert.equal(after.steps.length, 9);
    assert.equal(after.bytesDownloaded, null);
  } finally {
    if (prevAuto !== undefined) process.env.AUTO_DOWNLOAD_ANDROID_IMAGE = prevAuto;
    else delete process.env.AUTO_DOWNLOAD_ANDROID_IMAGE;
  }
});

test('ORDERED_SETUP_STEP_DEFS defines the exact 9 ordered setup steps', () => {
  assert.deepEqual(
    ORDERED_SETUP_STEP_DEFS.map((s) => s.label),
    [
      'Checking Environment',
      'Checking Docker',
      'Checking QEMU',
      'Downloading QEMU',
      'Installing QEMU',
      'Verifying QEMU',
      'Downloading Android Image',
      'Configuring Runtime',
      'Ready',
    ],
  );
});

test('computeSetupProgressPercent counts completed, skipped, and running download progress', () => {
  const steps = createInitialSetupSteps();
  assert.equal(computeSetupProgressPercent(steps, null, null), 0);

  steps[0].status = 'completed';
  steps[1].status = 'skipped';
  steps[2].status = 'completed';
  assert.equal(computeSetupProgressPercent(steps, null, null), 33);

  steps[3].status = 'running';
  const withDownload = computeSetupProgressPercent(steps, 50, 100);
  assert.ok(withDownload > 33 && withDownload < 45);

  for (const s of steps) s.status = 'completed';
  assert.equal(computeSetupProgressPercent(steps, null, null), 100);
});

test('sanitizeSetupStateForRole redacts paths, env vars, and commands for regular users', () => {
  const raw = {
    ...qemuInstaller.getState(),
    phase: 'Installation Failed' as const,
    runtimeDir: '/app/data/runtime',
    hasPrivileges: true,
    recommendedCommand: 'sudo apt-get install -y qemu-system-x86',
    adminDetails: 'Missing QEMU_BINARY_URL and ANDROID_IMAGE_URL in /app/data/images',
    hostingGuidance: 'Run docker compose up -d --build',
    lastError: 'Missing QEMU_BINARY_URL at /app/data/runtime',
    logs: [{ timestamp: new Date().toISOString(), level: 'error' as const, message: 'Internal /app/data leak' }],
  };

  const userView = sanitizeSetupStateForRole(raw, false);
  assert.equal(userView.runtimeDir, '');
  assert.equal(userView.hasPrivileges, false);
  assert.equal(userView.recommendedCommand, null);
  assert.equal(userView.adminDetails, null);
  assert.equal(userView.hostingGuidance, null);
  assert.equal(userView.logs.length, 0);
  assert.ok(!String(userView.lastError).includes('QEMU_BINARY_URL'));
  assert.ok(!String(userView.lastError).includes('/app/data'));

  const adminView = sanitizeSetupStateForRole(raw, true);
  assert.equal(adminView.runtimeDir, '/app/data/runtime');
  assert.equal(adminView.recommendedCommand, raw.recommendedCommand);
  assert.equal(adminView.logs.length, 1);
});

test('resolveDefaultStaticQemuSource returns verified HTTPS assets with SHA-256 for Linux x64/arm64', () => {
  const x64 = resolveDefaultStaticQemuSource('linux', 'x64');
  assert.ok(x64 && x64.length >= 2);
  for (const asset of x64) {
    assert.equal(isSafeDownloadUrl(asset.url), true);
    assert.match(asset.sha256, /^[a-f0-9]{64}$/);
  }

  const arm64 = resolveDefaultStaticQemuSource('linux', 'arm64');
  assert.ok(arm64 && arm64.length >= 2);
  for (const asset of arm64) {
    assert.equal(isSafeDownloadUrl(asset.url), true);
    assert.match(asset.sha256, /^[a-f0-9]{64}$/);
  }

  assert.equal(resolveDefaultStaticQemuSource('win32', 'x64'), null);
});

test('parseOfficialAndroid15Manifest parses real Google SDK XML and rejects unsafe entries', () => {
  const sampleXml = `
    <sdk-sys-img>
      <remotePackage path="system-images;android-35;default;x86_64">
        <display-name>Intel x86_64 Atom System Image</display-name>
        <archives>
          <archive>
            <complete>
              <size>769099654</size>
              <checksum type="sha1">2026a06409db630b56711afdbffb457c1dbaed49</checksum>
              <url>x86_64-35_r02.zip</url>
            </complete>
          </archive>
        </archives>
      </remotePackage>
      <remotePackage path="system-images;android-35;default;arm64-v8a">
        <display-name>ARM 64 v8a System Image</display-name>
        <archives>
          <archive>
            <complete>
              <size>769099654</size>
              <checksum type="sha1">aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa</checksum>
              <url>../../escape.zip</url>
            </complete>
          </archive>
        </archives>
      </remotePackage>
    </sdk-sys-img>
  `;
  const x64 = parseOfficialAndroid15Manifest(
    sampleXml,
    'https://dl.google.com/android/repository/sys-img/android/',
    'x86_64',
  );
  assert.ok(x64);
  assert.equal(x64.apiLevel, 35);
  assert.equal(x64.abi, 'x86_64');
  assert.equal(x64.url, 'https://dl.google.com/android/repository/sys-img/android/x86_64-35_r02.zip');
  assert.equal(x64.sha1, '2026a06409db630b56711afdbffb457c1dbaed49');

  const rejectedTraversal = parseOfficialAndroid15Manifest(
    sampleXml,
    'https://dl.google.com/android/repository/sys-img/android/',
    'arm64-v8a',
  );
  assert.equal(rejectedTraversal, null);
});

test('verifySha1IfProvided validates exact SHA-1 checksums and rejects mismatches', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moon-sha1-'));
  const file = path.join(tmpDir, 'sample.zip');
  const content = Buffer.from('moon-studio-android15-sha1-test');
  fs.writeFileSync(file, content);
  const expected = crypto.createHash('sha1').update(content).digest('hex');

  try {
    const ok = await verifySha1IfProvided(file, expected);
    assert.equal(ok.ok, true);
    assert.equal(ok.actual, expected);

    const bad = await verifySha1IfProvided(file, 'f'.repeat(40));
    assert.equal(bad.ok, false);
    assert.ok(bad.error?.includes('SHA-1'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('shouldAutoDownloadAndroidImage defaults on in production and npm/dev, and respects explicit overrides', () => {
  assert.equal(shouldAutoDownloadAndroidImage({ NODE_ENV: 'production' }), true);
  assert.equal(shouldAutoDownloadAndroidImage({ NODE_ENV: 'development' }), true);
  assert.equal(shouldAutoDownloadAndroidImage({ NODE_ENV: 'development', AUTO_DOWNLOAD_ANDROID_IMAGE: 'true' }), true);
  assert.equal(shouldAutoDownloadAndroidImage({ NODE_ENV: 'development', AUTO_DOWNLOAD_ANDROID_IMAGE: 'false' }), false);
  assert.equal(shouldAutoDownloadAndroidImage({ NODE_ENV: 'production', AUTO_DOWNLOAD_ANDROID_IMAGE: 'false' }), false);
  assert.equal(shouldAutoDownloadAndroidImage({ NODE_ENV: 'production', AUTO_DOWNLOAD_ANDROID_IMAGE: '0' }), false);
});

test('tryCopyPreloadedImages copies valid image and companion boot files only when target is empty', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'moon-preload-'));
  const preloadDir = path.join(tmpRoot, 'preload');
  const targetDir = path.join(tmpRoot, 'target');
  fs.mkdirSync(preloadDir, { recursive: true });
  fs.mkdirSync(targetDir, { recursive: true });

  try {
    fs.writeFileSync(path.join(preloadDir, 'android-15-system.img'), Buffer.alloc(1024 * 1024 + 64, 0x55));
    fs.writeFileSync(path.join(preloadDir, 'kernel-ranchu'), Buffer.from('fake-kernel-bytes'));
    fs.writeFileSync(path.join(preloadDir, 'ramdisk.img'), Buffer.from('fake-ramdisk-bytes'));
    fs.writeFileSync(path.join(preloadDir, 'vendor.img'), Buffer.from('fake-vendor-bytes'));

    const copied = tryCopyPreloadedImages(preloadDir, targetDir);
    assert.equal(copied.length, 1);
    assert.equal(fs.existsSync(path.join(targetDir, 'android-15-system.img')), true);
    assert.equal(fs.existsSync(path.join(targetDir, 'kernel-ranchu')), true);
    assert.equal(fs.existsSync(path.join(targetDir, 'ramdisk.img')), true);
    assert.equal(fs.existsSync(path.join(targetDir, 'vendor.img')), true);

    const second = tryCopyPreloadedImages(preloadDir, targetDir);
    assert.equal(second.length, 0);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('OFFICIAL_ANDROID_X86 constants point to safe HTTPS ISO URL with valid SHA-1', async () => {
  const mod = await import('./qemuInstaller.js');
  assert.equal(isSafeDownloadUrl(mod.OFFICIAL_ANDROID_X86_URL), true);
  assert.equal(mod.OFFICIAL_ANDROID_X86_FILENAME, 'android-x86_64-9.0-r2.iso');
  assert.match(mod.OFFICIAL_ANDROID_X86_SHA1, /^[a-f0-9]{40}$/);
  assert.equal(mod.OFFICIAL_ANDROID_X86_SHA1, '1cc85b5ed7c830ff71aecf8405c7281a9c995aa0');
});
