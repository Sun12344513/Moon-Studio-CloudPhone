import assert from 'node:assert/strict';
import fs from 'node:fs';
import { after, describe, it } from 'node:test';
import { sweepExpiredGuests, hashPassword } from './auth.js';
import { verifyFirebaseEmailToken } from './firebaseVerify.js';
import { store } from './store.js';
import { vmManager } from './vmManager.js';

const createdVmIds: string[] = [];
const createdUserIds: string[] = [];

after(() => {
  for (const vmId of createdVmIds) {
    const idx = store.db.vms.findIndex((v) => v.id === vmId);
    if (idx !== -1) store.db.vms.splice(idx, 1);
    delete store.db.logsByVm[vmId];
    const dir = store.getVmRootDir(vmId);
    if (fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
  for (const uid of createdUserIds) {
    const idx = store.db.users.findIndex((u) => u.id === uid);
    if (idx !== -1) store.db.users.splice(idx, 1);
  }
  store.db.notifications = store.db.notifications.filter((n) => !createdUserIds.includes(n.userId));
  store.saveNow();
});

describe('Per-VM isolated persistent logging', () => {
  it('writes creation logs immediately to each VM isolated log file and never mixes VMs', () => {
    const vmA = vmManager.createVm({
      ownerId: 'usr_test_log_a',
      ownerUsername: 'test_a',
      name: 'Iso Phone A',
      cpuCores: 2,
      ramMb: 2048,
      diskGb: 16,
      autoRestart: false,
    });
    const vmB = vmManager.createVm({
      ownerId: 'usr_test_log_b',
      ownerUsername: 'test_b',
      name: 'Iso Phone B',
      cpuCores: 2,
      ramMb: 2048,
      diskGb: 16,
      autoRestart: false,
    });
    createdVmIds.push(vmA.id, vmB.id);

    vmManager.appendLog(vmA.id, 'event', 'info', 'UNIQUE_MARKER_VM_A_ONLY');
    vmManager.appendLog(vmB.id, 'event', 'info', 'UNIQUE_MARKER_VM_B_ONLY');

    const logsA = vmManager.getVmLogs(vmA.id);
    const logsB = vmManager.getVmLogs(vmB.id);

    assert.ok(logsA.length >= 4, 'VM A should persist creation logs immediately');
    assert.ok(logsB.length >= 4, 'VM B should persist creation logs immediately');
    assert.ok(logsA.every((l) => l.vmId === vmA.id));
    assert.ok(logsB.every((l) => l.vmId === vmB.id));
    assert.ok(logsA.some((l) => l.message.includes('UNIQUE_MARKER_VM_A_ONLY')));
    assert.ok(!logsA.some((l) => l.message.includes('UNIQUE_MARKER_VM_B_ONLY')));
    assert.ok(logsB.some((l) => l.message.includes('UNIQUE_MARKER_VM_B_ONLY')));
    assert.ok(!logsB.some((l) => l.message.includes('UNIQUE_MARKER_VM_A_ONLY')));

    assert.deepEqual(vmManager.getVmLogs('nonexistent-vm-id-check'), []);
  });

  it('pins earliest creation logs even after more than 500 entries', () => {
    const vm = vmManager.createVm({
      ownerId: 'usr_test_pin',
      ownerUsername: 'test_pin',
      name: 'Pinned Log Phone',
      cpuCores: 2,
      ramMb: 2048,
      diskGb: 16,
      autoRestart: false,
    });
    createdVmIds.push(vm.id);

    const initialFirstMessage = store.db.logsByVm[vm.id][0]?.message;
    assert.ok(initialFirstMessage, 'Initial creation log should exist');

    for (let i = 0; i < 520; i++) {
      vmManager.appendLog(vm.id, 'system', 'debug', `burst-entry-${i}`);
    }

    assert.equal(
      store.db.logsByVm[vm.id][0]?.message,
      initialFirstMessage,
      'In-memory log buffer should preserve earliest creation record',
    );
    const persistedLogs = vmManager.getVmLogs(vm.id);
    assert.equal(
      persistedLogs[0]?.message,
      initialFirstMessage,
      'On-disk vm.log should preserve earliest creation record',
    );
    assert.ok(persistedLogs.some((l) => l.message === 'burst-entry-519'));
  });
});

describe('Firebase verification & 30-day unverified account retention', () => {
  it('safely rejects empty and malformed Firebase ID tokens', async () => {
    const emptyRes = await verifyFirebaseEmailToken('');
    assert.equal(emptyRes.ok, false);
    if (!emptyRes.ok) {
      assert.equal(emptyRes.code, 'invalid_token');
    }

    const badRes = await verifyFirebaseEmailToken('not-a-valid-jwt-token');
    assert.equal(badRes.ok, false);
  });

  it('computes 30-day countdown for unverified email accounts and clears it once verified', () => {
    const in30Days = new Date(Date.now() + 30 * 86_400_000).toISOString();
    const unverified = {
      id: 'usr_test_unv_days',
      email: 'pending@gmail.com',
      emailNormalized: 'pending@gmail.com',
      emailVerified: false,
      emailVerifiedAt: null,
      firebaseUid: null,
      displayName: 'Pending',
      username: 'pending_user',
      usernameNormalized: 'pending_user',
      avatarUrl: null,
      passwordHash: hashPassword('StrongPass123!'),
      role: 'user' as const,
      suspended: false,
      vmQuota: 3,
      maxCpuPerVm: 4,
      maxRamMbPerVm: 4096,
      createdAt: new Date().toISOString(),
      guestExpiresAt: in30Days,
      notificationPrefs: store.defaultNotificationPrefs(),
      preferences: store.defaultUserPreferences(),
      onboarding: store.defaultOnboarding(),
    };

    const pubUnverified = store.toPublicUser(unverified);
    assert.equal(pubUnverified.accountType, 'gmail_unverified');
    assert.ok(typeof pubUnverified.guestDaysRemaining === 'number' && pubUnverified.guestDaysRemaining >= 29);

    const pubVerified = store.toPublicUser({
      ...unverified,
      emailVerified: true,
      emailVerifiedAt: new Date().toISOString(),
      guestExpiresAt: null,
    });
    assert.equal(pubVerified.accountType, 'gmail_verified');
    assert.equal(pubVerified.guestDaysRemaining, null);
  });

  it('expires overdue unverified email accounts while keeping verified and admin accounts', () => {
    const pastIso = new Date(Date.now() - 86_400_000).toISOString();
    const makeUser = (overrides: Record<string, unknown>) => ({
      id: `usr_sweep_${Math.random().toString(36).slice(2, 9)}`,
      email: 'test@gmail.com',
      emailNormalized: 'test@gmail.com',
      emailVerified: false,
      displayName: 'Sweep User',
      username: `sw_${Math.random().toString(36).slice(2, 8)}`,
      usernameNormalized: `sw_${Math.random().toString(36).slice(2, 8)}`,
      avatarUrl: null,
      passwordHash: hashPassword('StrongPass123!'),
      role: 'user' as const,
      suspended: false,
      vmQuota: 3,
      maxCpuPerVm: 4,
      maxRamMbPerVm: 4096,
      createdAt: new Date().toISOString(),
      guestExpiresAt: pastIso,
      notificationPrefs: store.defaultNotificationPrefs(),
      preferences: store.defaultUserPreferences(),
      onboarding: store.defaultOnboarding(),
      ...overrides,
    });

    const expiredUnverified = makeUser({
      email: 'expired.unv@gmail.com',
      emailNormalized: 'expired.unv@gmail.com',
      emailVerified: false,
    });
    const verifiedUser = makeUser({
      email: 'verified.ok@gmail.com',
      emailNormalized: 'verified.ok@gmail.com',
      emailVerified: true,
    });
    const adminUser = makeUser({
      email: 'admin.keep@gmail.com',
      emailNormalized: 'admin.keep@gmail.com',
      emailVerified: false,
      role: 'admin' as const,
    });

    store.db.users.push(expiredUnverified, verifiedUser, adminUser);
    createdUserIds.push(expiredUnverified.id, verifiedUser.id, adminUser.id);

    const removed = sweepExpiredGuests();
    assert.ok(removed >= 1);
    assert.equal(store.db.users.some((u) => u.id === expiredUnverified.id), false);
    assert.equal(store.db.users.some((u) => u.id === verifiedUser.id), true);
    assert.equal(store.db.users.some((u) => u.id === adminUser.id), true);
  });
});
