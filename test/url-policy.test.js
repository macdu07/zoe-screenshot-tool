import test from 'node:test';
import assert from 'node:assert/strict';
import { assertSafeTarget, isAllowedSubresource, isPrivateAddress, normalizeHttpUrl, resolveWithDoh } from '../src/capture/url-policy.js';

function doh(records) {
  const calls = [];
  const fetchImpl = async (input) => {
    const url = new URL(input);
    calls.push(`${url.searchParams.get('name')}/${url.searchParams.get('type')}`);
    const answers = (records[url.searchParams.get('type')] || []).map((data) => ({ type: url.searchParams.get('type') === 'A' ? 1 : 28, data }));
    return Response.json({ Status: 0, Answer: answers });
  };
  return { fetchImpl, calls };
}

test('normalizes public HTTP URLs', () => {
  assert.equal(normalizeHttpUrl('example.com/path'), 'https://example.com/path');
});

test('rejects local-file and credential-bearing URLs', () => {
  assert.throws(() => normalizeHttpUrl('file:///etc/passwd'), { code: 'FORBIDDEN_TARGET' });
  assert.throws(() => normalizeHttpUrl('https://user:pass@example.com'), { code: 'FORBIDDEN_TARGET' });
});

test('recognizes private and reserved IP ranges', () => {
  for (const address of ['127.0.0.1', '10.1.2.3', '172.20.1.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '::1', '::', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:169.254.169.254']) {
    assert.equal(isPrivateAddress(address), true, address);
  }
  for (const address of ['8.8.8.8', '93.184.216.34', '2606:4700:4700::1111']) assert.equal(isPrivateAddress(address), false, address);
  assert.equal(isPrivateAddress('not-an-ip'), true);
});

test('rejects literal private and reserved targets without DNS', async () => {
  const { fetchImpl, calls } = doh({});
  for (const target of ['http://127.0.0.1', 'http://2130706433/', 'http://[::1]/', 'http://169.254.169.254/latest', 'http://localhost:8080', 'http://app.localhost', 'http://metadata.google.internal']) {
    await assert.rejects(assertSafeTarget(target, { fetchImpl }), { code: 'FORBIDDEN_TARGET' }, target);
  }
  assert.deepEqual(calls, []);
});

test('rejects hostnames resolving to private addresses', async () => {
  const { fetchImpl } = doh({ A: ['93.184.216.34', '127.0.0.1'] });
  await assert.rejects(assertSafeTarget('https://example.com', { fetchImpl }), { code: 'FORBIDDEN_TARGET' });
});

test('rejects hostnames whose IPv6 record is private', async () => {
  const { fetchImpl } = doh({ A: ['93.184.216.34'], AAAA: ['::1'] });
  await assert.rejects(assertSafeTarget('https://example.com', { fetchImpl }), { code: 'FORBIDDEN_TARGET' });
});

test('accepts hostnames when every resolved address is public', async () => {
  const { fetchImpl, calls } = doh({ A: ['93.184.216.34'], AAAA: ['2606:2800:220:1::1'] });
  assert.equal(await assertSafeTarget('example.com', { fetchImpl }), 'https://example.com/');
  assert.deepEqual(calls.sort(), ['example.com/A', 'example.com/AAAA']);
});

test('accepts a public literal IP without DNS', async () => {
  const { fetchImpl, calls } = doh({});
  assert.equal(await assertSafeTarget('http://93.184.216.34/', { fetchImpl }), 'http://93.184.216.34/');
  assert.deepEqual(calls, []);
});

test('fails closed when DNS resolution fails or returns nothing', async () => {
  await assert.rejects(assertSafeTarget('https://example.com', { fetchImpl: async () => { throw new Error('network'); } }), { code: 'DNS_FAILED' });
  await assert.rejects(assertSafeTarget('https://example.com', { fetchImpl: async () => new Response('bad', { status: 502 }) }), { code: 'DNS_FAILED' });
  await assert.rejects(assertSafeTarget('https://missing.example', { fetchImpl: async () => Response.json({ Status: 3 }) }), { code: 'DNS_FAILED' });
  await assert.rejects(assertSafeTarget('https://empty.example', { fetchImpl: doh({}).fetchImpl }), { code: 'FORBIDDEN_TARGET' });
});

test('skips checks for private targets only when explicitly allowed', async () => {
  assert.equal(await assertSafeTarget('http://localhost:3000', { allowPrivate: true, fetchImpl: async () => { throw new Error('unused'); } }), 'http://localhost:3000/');
});

test('resolves A and AAAA records through DNS over HTTPS', async () => {
  const { fetchImpl } = doh({ A: ['1.2.3.4'], AAAA: ['2001:4860::1'] });
  assert.deepEqual((await resolveWithDoh('example.com', fetchImpl)).sort(), ['1.2.3.4', '2001:4860::1']);
});

test('filters page subresources syntactically', () => {
  for (const url of ['data:image/png;base64,AA', 'blob:https://example.com/id', 'about:blank', 'https://cdn.example.com/app.js', 'http://93.184.216.34/x.png']) {
    assert.equal(isAllowedSubresource(url), true, url);
  }
  for (const url of ['file:///etc/passwd', 'ftp://example.com/x', 'http://127.0.0.1/admin', 'http://[::1]/', 'http://localhost/', 'http://169.254.169.254/', 'https://user:pass@example.com/']) {
    assert.equal(isAllowedSubresource(url), false, url);
  }
  assert.equal(isAllowedSubresource('http://127.0.0.1/', { allowPrivate: true }), true);
});

test('treats IPv6 transition forms that embed private IPv4 as private', () => {
  for (const address of ['2002:7f00:1::', '2002:a00:1::1', '::ffff:0:127.0.0.1', '64:ff9b:1::7f00:1']) assert.equal(isPrivateAddress(address), true, address);
  assert.equal(isPrivateAddress('2002:808:808::1'), false);
});

test('ignores trailing dots when matching blocked hostnames', async () => {
  for (const url of ['http://localhost./', 'http://foo.localhost./', 'http://metadata.google.internal./']) {
    assert.equal(isAllowedSubresource(url), false, url);
    await assert.rejects(assertSafeTarget(url, { fetchImpl: async () => { throw new Error('DNS must not be used'); } }), { code: 'FORBIDDEN_TARGET' }, url);
  }
});
