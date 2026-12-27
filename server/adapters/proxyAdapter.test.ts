import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildProxyScrapeAccountUrl,
  buildProxyScrapeFreeUrl,
  evaluateFailureConfirmation,
  fetchFromProxyProviderApi,
  isProxyExpired,
  isSafeProviderUrl,
  isSafePublicHost,
  parseProviderProxyPayload,
  redactProxySecrets,
  shouldSendProxyAlert,
  type ProxyProbeResult,
} from './proxyAdapter.js';

function makeProbe(overrides: Partial<ProxyProbeResult> = {}): ProxyProbeResult {
  return {
    ok: false,
    status: 'offline',
    displayStatus: 'Offline',
    latencyMs: null,
    outboundIp: null,
    outboundVerified: false,
    errorCode: 'MS-NET-401',
    errorMessage: 'Proxy không phản hồi',
    isTransient: true,
    ...overrides,
  };
}

test('isSafePublicHost blocks loopback, private RFC1918, metadata, and invalid hosts', () => {
  assert.equal(isSafePublicHost('127.0.0.1'), false);
  assert.equal(isSafePublicHost('localhost'), false);
  assert.equal(isSafePublicHost('10.0.0.5'), false);
  assert.equal(isSafePublicHost('192.168.1.10'), false);
  assert.equal(isSafePublicHost('172.16.0.1'), false);
  assert.equal(isSafePublicHost('172.31.255.1'), false);
  assert.equal(isSafePublicHost('169.254.169.254'), false);
  assert.equal(isSafePublicHost('metadata.google.internal'), false);
  assert.equal(isSafePublicHost('::1'), false);
  assert.equal(isSafePublicHost('::ffff:127.0.0.1'), false);
  assert.equal(isSafePublicHost(''), false);

  assert.equal(isSafePublicHost('203.0.113.45'), true);
  assert.equal(isSafePublicHost('8.8.8.8'), true);
  assert.equal(isSafePublicHost('proxy.example.com'), true);
  assert.equal(isSafePublicHost('172.32.0.1'), true);
});

test('isSafeProviderUrl only allows http/https URLs pointing to public hosts', () => {
  assert.equal(isSafeProviderUrl('https://api.example.com/proxies'), true);
  assert.equal(isSafeProviderUrl('http://203.0.113.10:8080/list'), true);
  assert.equal(isSafeProviderUrl('file:///etc/passwd'), false);
  assert.equal(isSafeProviderUrl('http://127.0.0.1:3000/api'), false);
  assert.equal(isSafeProviderUrl('http://169.254.169.254/latest/meta-data'), false);
  assert.equal(isSafeProviderUrl('not-a-url'), false);
});

test('evaluateFailureConfirmation distinguishes transient blips from confirmed failures', () => {
  // First transient timeout does NOT confirm
  const first = evaluateFailureConfirmation(
    makeProbe({ errorCode: 'MS-NET-403', displayStatus: 'Timeout', isTransient: true }),
    0,
    2,
  );
  assert.equal(first.confirmedFailure, false);
  assert.equal(first.nextConsecutiveFailures, 1);

  // Second consecutive transient timeout DOES confirm
  const second = evaluateFailureConfirmation(
    makeProbe({ errorCode: 'MS-NET-403', displayStatus: 'Timeout', isTransient: true }),
    1,
    2,
  );
  assert.equal(second.confirmedFailure, true);
  assert.equal(second.nextConsecutiveFailures, 2);
  assert.equal(second.displayStatus, 'Timeout');

  // Hard failure (e.g., 407 auth failed / expired / refused) confirms immediately
  const authFail = evaluateFailureConfirmation(
    makeProbe({ errorCode: 'MS-NET-404', displayStatus: 'Error', isTransient: false }),
    0,
    2,
  );
  assert.equal(authFail.confirmedFailure, true);
  assert.equal(authFail.displayStatus, 'Error');

  // Recovery resets counter cleanly
  const recovered = evaluateFailureConfirmation(
    makeProbe({ ok: true, status: 'online', displayStatus: 'Online', errorCode: null, isTransient: false }),
    3,
    2,
  );
  assert.equal(recovered.confirmedFailure, false);
  assert.equal(recovered.nextConsecutiveFailures, 0);
  assert.equal(recovered.displayStatus, 'Online');
});

test('shouldSendProxyAlert respects cooldown interval to avoid spam', () => {
  const now = Date.parse('2026-12-27T10:00:00.000Z');
  const cooldownMs = 15 * 60 * 1000;

  assert.equal(shouldSendProxyAlert(null, cooldownMs, now), true);
  assert.equal(shouldSendProxyAlert('2026-12-27T09:50:00.000Z', cooldownMs, now), false);
  assert.equal(shouldSendProxyAlert('2026-12-27T09:44:59.000Z', cooldownMs, now), true);
  assert.equal(shouldSendProxyAlert('invalid-date', cooldownMs, now), true);
});

test('isProxyExpired detects expired ISO timestamps accurately', () => {
  const now = Date.parse('2026-12-27T10:00:00.000Z');
  assert.equal(isProxyExpired(null, now), false);
  assert.equal(isProxyExpired('2026-12-28T00:00:00.000Z', now), false);
  assert.equal(isProxyExpired('2026-12-27T09:59:59.000Z', now), true);
});

test('redactProxySecrets strips authorization headers and embedded credentials', () => {
  const raw =
    'GET failed Proxy-Authorization: Basic abc123== Authorization: Bearer secret-tok http://user:pass@203.0.113.5:8080';
  const cleaned = redactProxySecrets(raw);
  assert.equal(cleaned.includes('abc123=='), false);
  assert.equal(cleaned.includes('secret-tok'), false);
  assert.equal(cleaned.includes('user:pass'), false);
  assert.equal(cleaned.includes('[REDACTED]'), true);
});

test('parseProviderProxyPayload accepts array/data/proxies shapes and filters unsafe/invalid entries', () => {
  const fromArray = parseProviderProxyPayload(
    [
      { ip: '203.0.113.10', port: 8080, protocol: 'socks5', country: 'SG' },
      { ip: '127.0.0.1', port: 8080, protocol: 'http' }, // blocked loopback
      { ip: '192.168.1.5', port: 3128, protocol: 'http' }, // blocked RFC1918
      { ip: '203.0.113.11', port: 99999, protocol: 'http' }, // invalid port
    ],
    'TestProvider',
  );
  assert.equal(fromArray.length, 1);
  assert.equal(fromArray[0].ip, '203.0.113.10');
  assert.equal(fromArray[0].protocol, 'socks5');
  assert.equal(fromArray[0].provider, 'TestProvider');

  const fromData = parseProviderProxyPayload(
    { data: [{ host: '198.51.100.20', port: 3128, type: 'https', country_code: 'JP' }] },
    'ProviderB',
  );
  assert.equal(fromData.length, 1);
  assert.equal(fromData[0].country, 'JP');

  const fromProxies = parseProviderProxyPayload(
    { proxies: [{ address: '198.51.100.21', port: 8000, status: 'offline' }] },
    'ProviderC',
  );
  assert.equal(fromProxies.length, 1);
  assert.equal(fromProxies[0].enabled, false);
});

test('buildProxyScrapeFreeUrl builds valid official v4 Free API query params with clamping', () => {
  const defaultUrl = new URL(buildProxyScrapeFreeUrl({}));
  assert.equal(defaultUrl.origin + defaultUrl.pathname, 'https://api.proxyscrape.com/v4/free-proxy-list/get');
  assert.equal(defaultUrl.searchParams.get('request'), 'display_proxies');
  assert.equal(defaultUrl.searchParams.get('protocol'), 'all');
  assert.equal(defaultUrl.searchParams.get('country'), 'all');
  assert.equal(defaultUrl.searchParams.get('format'), 'json');
  assert.equal(defaultUrl.searchParams.get('limit'), '25');
  assert.equal(defaultUrl.searchParams.get('timeout'), '10000');

  const filteredUrl = new URL(
    buildProxyScrapeFreeUrl({ protocol: 'socks5', country: 'SG', timeoutMs: 999999, limit: 200 }),
  );
  assert.equal(filteredUrl.searchParams.get('protocol'), 'socks5');
  assert.equal(filteredUrl.searchParams.get('country'), 'sg');
  assert.equal(filteredUrl.searchParams.get('timeout'), '20000');
  assert.equal(filteredUrl.searchParams.get('limit'), '50');
});

test('buildProxyScrapeAccountUrl sanitizes subAccountId and builds official v4 Account URL', () => {
  const url = new URL(
    buildProxyScrapeAccountUrl({ subAccountId: 'sub_123/../bad', protocol: 'socks5', country: 'US' }),
  );
  assert.equal(url.origin + url.pathname, 'https://api.proxyscrape.com/v4/account/sub_123bad/datacenter');
  assert.equal(url.searchParams.get('protocol'), 'socks5');
  assert.equal(url.searchParams.get('format'), 'json');
  assert.equal(url.searchParams.get('type'), 'displayproxies');
  assert.equal(url.searchParams.get('country'), 'us');
});

test('parseProviderProxyPayload handles ProxyScrape v4 JSON shape and rejects unsafe hosts', () => {
  const payload = {
    shown_records: 3,
    total_records: 3,
    proxies: [
      { ip: '203.0.113.42', port: 8080, protocol: 'http', alive: true, country: 'VN' },
      { ip: '198.51.100.77', port: 1080, protocol: 'socks5', alive: true, country_code: 'SG' },
      { ip: '10.0.0.1', port: 3128, protocol: 'http', alive: true }, // private blocked
    ],
  };
  const res = parseProviderProxyPayload(payload, 'ProxyScrape');
  assert.equal(res.length, 2);
  assert.equal(res[0].provider, 'ProxyScrape');
  assert.equal(res[0].protocol, 'http');
  assert.equal(res[0].country, 'VN');
  assert.equal(res[1].protocol, 'socks5');
  assert.equal(res[1].country, 'SG');
});

test('fetchFromProxyProviderApi respects disabled flag and missing paid account credentials without fabricating IPs', async () => {
  const disabled = await fetchFromProxyProviderApi({
    mode: 'proxyscrape_free',
    enabled: false,
    providerName: 'ProxyScrape',
  });
  assert.equal(disabled.configured, false);
  assert.deepEqual(disabled.proxies, []);

  const prevKey = process.env.PROXY_PROVIDER_API_KEY;
  const prevSub = process.env.PROXYSCRAPE_SUBACCOUNT_ID;
  delete process.env.PROXY_PROVIDER_API_KEY;
  delete process.env.PROXYSCRAPE_SUBACCOUNT_ID;
  try {
    const missingAccount = await fetchFromProxyProviderApi({
      mode: 'proxyscrape_account',
      apiToken: '',
      subAccountId: '',
    });
    assert.equal(missingAccount.configured, false);
    assert.equal(missingAccount.mode, 'proxyscrape_account');
    assert.deepEqual(missingAccount.proxies, []);
    assert.ok(missingAccount.error);
  } finally {
    if (prevKey !== undefined) process.env.PROXY_PROVIDER_API_KEY = prevKey;
    if (prevSub !== undefined) process.env.PROXYSCRAPE_SUBACCOUNT_ID = prevSub;
  }
});
