import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/worker.js';
import { cookieFrom } from './helpers/env.js';
import { fakeBrowserProvider, fakeRateLimiter } from './helpers/fake-browser.js';
import { resetTables, startPlatform } from './helpers/platform.js';

const PUBLIC_TARGET = 'http://93.184.216.34/';
const platform = await startPlatform();
test.after(() => platform.dispose());
test.beforeEach(() => resetTables(platform.env));

function setup(scenario = {}, { limiter = fakeRateLimiter(), fetchImpl } = {}) {
  const provider = fakeBrowserProvider(scenario);
  const app = buildApp({ browserProvider: provider, fetchImpl: fetchImpl ?? (async () => { throw new Error('DNS must not be used'); }) });
  const env = { ...platform.env, CAPTURE_RATE_LIMITER: limiter };
  const call = (path, init = {}) => app.fetch(new Request(`https://zoe.test${path}`, init), env);
  const post = (body, headers = {}) => call('/api/screenshot', { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  return { provider, limiter, env, call, post };
}

test('captures, persists and lists a screenshot for its owner', async () => {
  const { post, call, provider, env } = setup({ scrollHeight: 2400 });
  const response = await post({ url: PUBLIC_TARGET, width: 1280, height: 800, format: 'webp', quality: 80, scale: 2, fullPage: true });
  assert.equal(response.status, 200);
  const { success, data } = await response.json();
  assert.equal(success, true);
  assert.match(data.id, /^[a-f0-9]{24}$/);
  assert.equal(data.filename, `screenshot-${data.id}.webp`);
  assert.deepEqual(
    { url: data.url, width: data.width, height: data.height, effectiveWidth: data.effectiveWidth, effectiveHeight: data.effectiveHeight, scale: data.scale, format: data.format, quality: data.quality, fullPage: data.fullPage, sizeBytes: data.sizeBytes, sizeFormatted: data.sizeFormatted },
    { url: PUBLIC_TARGET, width: 1280, height: 2400, effectiveWidth: 2560, effectiveHeight: 4800, scale: 2, format: 'webp', quality: 80, fullPage: true, sizeBytes: 4, sizeFormatted: '4 Bytes' }
  );
  assert.equal(typeof data.durationMs, 'number');
  assert.ok(!Number.isNaN(Date.parse(data.timestamp)));
  assert.equal(data.downloadUrl, `/api/download/${data.filename}`);
  assert.equal(data.viewUrl, `/storage/screenshots/${data.filename}`);
  assert.deepEqual(provider.state.screenshotOptions, { type: 'webp', fullPage: true, quality: 80 });
  assert.equal(provider.state.opened, provider.state.released);
  assert.equal(provider.state.contextsClosed, 1);
  assert.ok(await env.SCREENSHOTS.head(`screenshots/${data.filename}`));
  const history = await (await call('/api/history', { headers: { Cookie: cookieFrom(response) } })).json();
  assert.deepEqual(history.data.map((item) => item.id), [data.id]);
});

test('rejects a capture request without a URL', async () => {
  const { call } = setup();
  const response = await call('/api/screenshot', { method: 'POST' });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { success: false, error: 'Website URL is required' });
});

test('accepts form-encoded capture requests like the previous server', async () => {
  const { call } = setup();
  const response = await call('/api/screenshot', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `url=${encodeURIComponent(PUBLIC_TARGET)}&format=jpg&fullPage=false` });
  assert.equal(response.status, 200);
  const { data } = await response.json();
  assert.equal(data.format, 'jpg');
  assert.equal(data.fullPage, false);
});

test('rejects capture request bodies larger than 64 KB', async () => {
  const { post, provider } = setup();
  const response = await post({ url: PUBLIC_TARGET, padding: 'x'.repeat(70 * 1024) });
  assert.equal(response.status, 413);
  assert.equal((await response.json()).code, 'PAYLOAD_TOO_LARGE');
  assert.equal(provider.state.opened, 0);
});

test('refuses private targets before opening a browser', async () => {
  const { post, provider } = setup();
  const response = await post({ url: 'http://169.254.169.254/latest/meta-data' });
  assert.equal(response.status, 403);
  assert.equal((await response.json()).code, 'FORBIDDEN_TARGET');
  assert.equal(provider.state.opened, 0);
});

test('resolves hostnames with DNS over HTTPS before capturing', async () => {
  const fetchImpl = async (input) => {
    const type = new URL(input).searchParams.get('type');
    return Response.json({ Status: 0, Answer: type === 'A' ? [{ type: 1, data: '10.0.0.5' }] : [] });
  };
  const { post, provider } = setup({}, { fetchImpl });
  const response = await post({ url: 'intranet.example.com' });
  assert.equal(response.status, 403);
  assert.equal(provider.state.opened, 0);
});

test('streams a direct capture without persisting it', async () => {
  const { call, env } = setup();
  const response = await call(`/api/screenshot/direct?url=${encodeURIComponent(PUBLIC_TARGET)}&format=jpg&fullPage=false`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'image/jpeg');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('content-length'), '4');
  assert.deepEqual([...new Uint8Array(await response.arrayBuffer())], [137, 80, 78, 71]);
  assert.equal((await env.SCREENSHOTS.list()).objects.length, 0);
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM captures').first()).n, 0);
});

test('reports direct capture input and capture errors as text', async () => {
  const { call } = setup({ status: 404 });
  const missing = await call('/api/screenshot/direct');
  assert.equal(missing.status, 400);
  assert.equal(await missing.text(), 'Missing "url" parameter');
  const failed = await call(`/api/screenshot/direct?url=${encodeURIComponent(PUBLIC_TARGET)}`);
  assert.equal(failed.status, 502);
  assert.equal(await failed.text(), 'Failed to capture screenshot: Target website returned HTTP 404');
});

test('rate limits captures per client IP', async () => {
  const limiter = fakeRateLimiter({ allow: false });
  const { post, call, provider } = setup({}, { limiter });
  const response = await post({ url: PUBLIC_TARGET }, { 'CF-Connecting-IP': '203.0.113.9' });
  assert.equal(response.status, 429);
  assert.deepEqual(await response.json(), { success: false, code: 'RATE_LIMITED', error: 'Too many capture requests. Please try again later.' });
  assert.equal((await call(`/api/screenshot/direct?url=${encodeURIComponent(PUBLIC_TARGET)}`)).status, 429);
  assert.deepEqual(limiter.keys, ['203.0.113.9', 'unknown']);
  assert.equal(provider.state.opened, 0);
});

test('maps Browser Run capacity errors to QUEUE_FULL', async () => {
  const { post } = setup({ openError: new Error('Unable to create new browser: code: 429: message: Too many browsers') });
  const response = await post({ url: PUBLIC_TARGET });
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { success: false, code: 'QUEUE_FULL', error: 'Capture queue is full. Please try again later.' });
});

test('maps upstream HTTP errors and navigation timeouts', async () => {
  const notFound = await setup({ status: 404 }).post({ url: PUBLIC_TARGET });
  assert.equal(notFound.status, 502);
  assert.deepEqual(await notFound.json(), { success: false, code: 'UPSTREAM_ERROR', error: 'Target website returned HTTP 404' });
  const timeout = await setup({ gotoError: new Error('Navigation timeout of 30000 ms exceeded') }).post({ url: PUBLIC_TARGET });
  assert.equal(timeout.status, 504);
  assert.equal((await timeout.json()).code, 'NAVIGATION_TIMEOUT');
});

test('enforces page height, pixel and file-size limits and releases the browser', async () => {
  const tall = setup({ scrollHeight: 30_001 });
  const tallResponse = await tall.post({ url: PUBLIC_TARGET, scale: 1 });
  assert.equal(tallResponse.status, 413);
  assert.deepEqual(await tallResponse.json(), { success: false, code: 'RESOURCE_LIMIT', error: 'Page height exceeds the 30000px limit' });
  assert.equal(tall.provider.state.released, 1);
  assert.equal(tall.provider.state.contextsClosed, 1);
  const pixels = await setup({ scrollHeight: 20_000 }).post({ url: PUBLIC_TARGET, width: 3840, scale: 3 });
  assert.equal((await pixels.json()).error, 'Rendered screenshot exceeds the configured pixel limit');
  const bytes = setup({ bytes: new Uint8Array(11) });
  bytes.env.MAX_SCREENSHOT_BYTES = '10';
  assert.equal((await (await bytes.post({ url: PUBLIC_TARGET })).json()).error, 'Screenshot exceeds the configured file-size limit');
});

test('falls back from WebP to JPEG beyond the WebP dimension limit', async () => {
  const { post, provider } = setup({ scrollHeight: 9000 });
  const { data } = await (await post({ url: PUBLIC_TARGET, width: 1280, format: 'webp', scale: 2 })).json();
  assert.equal(data.format, 'jpg');
  assert.match(data.filename, /\.jpg$/);
  assert.equal(provider.state.screenshotOptions.type, 'jpeg');
});

test('emulates mobile devices and color schemes', async () => {
  const { post, provider } = setup();
  await post({ url: PUBLIC_TARGET, isMobile: true, colorScheme: 'dark', width: 393, height: 852, scale: 3 });
  assert.match(provider.state.userAgent, /iPhone/);
  assert.deepEqual(provider.state.viewport, { width: 393, height: 852, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  assert.deepEqual(provider.state.mediaFeatures, [{ name: 'prefers-color-scheme', value: 'dark' }]);
});

test('blocks page subresources that target private networks', async () => {
  const { post, provider } = setup();
  await post({ url: PUBLIC_TARGET });
  const outcomes = [];
  const request = (url) => ({ url: () => url, continue: async () => outcomes.push(`continue ${url}`), abort: async (reason) => outcomes.push(`abort ${url} ${reason}`) });
  for (const url of ['https://cdn.example.com/a.js', 'http://127.0.0.1/admin', 'data:image/png;base64,AA', 'file:///etc/passwd']) await provider.state.requestHandler(request(url));
  assert.deepEqual(outcomes, [
    'continue https://cdn.example.com/a.js',
    'abort http://127.0.0.1/admin blockedbyclient',
    'continue data:image/png;base64,AA',
    'abort file:///etc/passwd blockedbyclient'
  ]);
});

test('discards the browser session when its context cannot be closed', async () => {
  const { post, provider } = setup({ contextCloseError: new Error('target closed') });
  await post({ url: PUBLIC_TARGET });
  assert.equal(provider.state.discarded, 1);
});
