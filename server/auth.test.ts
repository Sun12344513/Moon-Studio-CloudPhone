import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_ADMIN_EMAIL,
  PRESERVED_OWNER_EMAILS,
  PRIMARY_ADMIN_EMAIL,
  isPreservedOwnerEmail,
  isPrivilegedAdminEmail,
  resolveAccountRoleForVerifiedEmail,
} from './auth.js';

describe('admin and preserved owner email role resolution', () => {
  it('defaults PRIMARY_ADMIN_EMAIL to thienanaccphu12@gmail.com when ADMIN_EMAIL is unset', () => {
    assert.equal(DEFAULT_ADMIN_EMAIL, 'thienanaccphu12@gmail.com');
    if (!process.env.ADMIN_EMAIL) {
      assert.equal(PRIMARY_ADMIN_EMAIL, 'thienanaccphu12@gmail.com');
    }
  });

  it('preserves thienan291006@gmail.com and thienan12344501@gmail.com as owner emails', () => {
    assert.deepEqual([...PRESERVED_OWNER_EMAILS], [
      'thienan291006@gmail.com',
      'thienan12344501@gmail.com',
    ]);
    assert.equal(isPreservedOwnerEmail('THIENAN291006@GMAIL.COM'), true);
    assert.equal(isPreservedOwnerEmail('thienan12344501@gmail.com'), true);
    assert.equal(isPreservedOwnerEmail('thienanaccphu12@gmail.com'), false);
    assert.equal(isPrivilegedAdminEmail('thienanaccphu12@gmail.com'), true);
    assert.equal(isPrivilegedAdminEmail('thienan291006@gmail.com'), true);
    assert.equal(isPrivilegedAdminEmail('thienan12344501@gmail.com'), true);
    assert.equal(isPrivilegedAdminEmail('random@gmail.com'), false);
  });

  it('never grants admin or owner when emailVerified is false', () => {
    assert.deepEqual(resolveAccountRoleForVerifiedEmail('thienanaccphu12@gmail.com', false), {
      role: 'user',
      firebaseRole: 'user',
    });
    assert.deepEqual(resolveAccountRoleForVerifiedEmail('thienan291006@gmail.com', false), {
      role: 'user',
      firebaseRole: 'user',
    });
    assert.deepEqual(resolveAccountRoleForVerifiedEmail('thienan12344501@gmail.com', false), {
      role: 'user',
      firebaseRole: 'user',
    });
  });

  it('grants admin/owner strictly when emailVerified is true', () => {
    assert.deepEqual(resolveAccountRoleForVerifiedEmail('thienanaccphu12@gmail.com', true), {
      role: 'admin',
      firebaseRole: 'admin',
    });
    assert.deepEqual(resolveAccountRoleForVerifiedEmail('thienan291006@gmail.com', true), {
      role: 'admin',
      firebaseRole: 'owner',
    });
    assert.deepEqual(resolveAccountRoleForVerifiedEmail('thienan12344501@gmail.com', true), {
      role: 'admin',
      firebaseRole: 'owner',
    });
    assert.deepEqual(resolveAccountRoleForVerifiedEmail('regular.user@gmail.com', true), {
      role: 'user',
      firebaseRole: 'user',
    });
  });
});
