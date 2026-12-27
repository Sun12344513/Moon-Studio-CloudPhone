import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeGuestDaysRemaining,
  generateVmDisplayId,
  isEditableElementTag,
  isValidDisplayId,
  isValidPackageName,
  normalizeAndroidRelativePath,
  redactSecrets,
  toAndroidAbsolutePath,
  toBreadcrumbLabel,
  validateDisplayName,
  validateGmailEmail,
  validatePasswordMatch,
  validateUsername,
} from './validation';

test('validateGmailEmail strictly allows only @gmail.com addresses', () => {
  assert.equal(validateGmailEmail('thienan291006@gmail.com').valid, true);
  assert.equal(validateGmailEmail('USER.Name+1@GMAIL.COM').valid, true);
  assert.equal(validateGmailEmail('user@yahoo.com').valid, false);
  assert.equal(validateGmailEmail('user@moonstudio.us.ci').valid, false);
  assert.equal(validateGmailEmail('').valid, false);
});

test('validateDisplayName enforces 3..20 chars and allows special characters', () => {
  assert.equal(validateDisplayName('An!').valid, true);
  assert.equal(validateDisplayName('Moon Studio ★').valid, true);
  assert.equal(validateDisplayName('  ').valid, false);
  assert.equal(validateDisplayName('ab').valid, false);
  assert.equal(validateDisplayName('a'.repeat(21)).valid, false);
});

test('validateUsername enforces Moon Studio @ rules', () => {
  for (const ok of ['r_b', 'hvvv_ggssg', 'robx_VN', 'MoonStudio', 'abc']) {
    assert.equal(validateUsername(ok).valid, true, `expected ${ok} to be valid`);
  }
  for (const bad of ['_jshs', 'jsheh_', 'a..b', 'moon@studio', 'ab', 'a'.repeat(21)]) {
    assert.equal(validateUsername(bad).valid, false, `expected ${bad} to be invalid`);
  }
});

test('validatePasswordMatch detects mismatches immediately', () => {
  assert.equal(validatePasswordMatch('MoonPass123', 'MoonPass123').valid, true);
  assert.equal(validatePasswordMatch('MoonPass123', 'MoonPass124').valid, false);
  assert.equal(validatePasswordMatch('MoonPass123', '').valid, false);
});

test('Android path normalization blocks traversal and builds breadcrumb labels', () => {
  assert.equal(normalizeAndroidRelativePath('/storage/emulated/0/Download'), 'Download');
  assert.equal(normalizeAndroidRelativePath('../../etc/passwd'), 'etc/passwd');
  assert.equal(normalizeAndroidRelativePath('Download/../Pictures/Moon'), 'Pictures/Moon');
  assert.equal(toAndroidAbsolutePath('Download'), '/storage/emulated/0/Download');
  assert.equal(toBreadcrumbLabel('Download'), '0 / Download');
  assert.equal(toBreadcrumbLabel(''), '0');
});

test('computeGuestDaysRemaining calculates remaining days accurately', () => {
  const now = Date.parse('2026-01-01T00:00:00.000Z');
  assert.equal(computeGuestDaysRemaining('2026-01-31T00:00:00.000Z', now), 30);
  assert.equal(computeGuestDaysRemaining('2025-12-31T00:00:00.000Z', now), 0);
  assert.equal(computeGuestDaysRemaining(null, now), null);
});

test('redactSecrets strips sensitive keys, tokens, and passwords', () => {
  const input = 'Error password=SuperSecretValue token:abc123 Bearer eyJhbGciOiJIUzI1NiJ9';
  const output = redactSecrets(input);
  assert.equal(output.includes('SuperSecretValue'), false);
  assert.equal(output.includes('eyJhbGciOiJIUzI1NiJ9'), false);
  assert.equal(output.includes('[REDACTED]'), true);
});

test('isValidPackageName checks Android reverse-DNS format', () => {
  assert.equal(isValidPackageName('com.termux'), true);
  assert.equal(isValidPackageName('com.moonstudio.cloudphone'), true);
  assert.equal(isValidPackageName('invalidpackage'), false);
  assert.equal(isValidPackageName('123.bad'), false);
});

test('generateVmDisplayId creates immutable short #MS-XXXXXX IDs within 10 chars', () => {
  const existing = new Set<string>();
  for (let i = 0; i < 40; i++) {
    const id = generateVmDisplayId(existing);
    assert.equal(isValidDisplayId(id), true, `invalid displayId: ${id}`);
    assert.equal(id.length <= 10, true, `displayId too long: ${id}`);
    assert.equal(existing.has(id), false, `duplicate displayId: ${id}`);
    existing.add(id);
  }
});

test('isValidDisplayId strictly enforces #MS-XXXXXX format', () => {
  assert.equal(isValidDisplayId('#MS-A1B2C3'), true);
  assert.equal(isValidDisplayId('MS-A1B2C3'), false);
  assert.equal(isValidDisplayId('#MS-12345'), false);
  assert.equal(isValidDisplayId('#MS-1234567'), false);
  assert.equal(isValidDisplayId('#ms-a1b2c3'), false);
});

test('isEditableElementTag skips form inputs and contenteditable targets', () => {
  assert.equal(isEditableElementTag('input', false), true);
  assert.equal(isEditableElementTag('TEXTAREA', false), true);
  assert.equal(isEditableElementTag('select', false), true);
  assert.equal(isEditableElementTag('div', true), true);
  assert.equal(isEditableElementTag('div', false), false);
  assert.equal(isEditableElementTag('canvas', false), false);
  assert.equal(isEditableElementTag(undefined, false), false);
});

