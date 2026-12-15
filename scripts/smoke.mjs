#!/usr/bin/env node
/**
 * End-to-end smoke test against a running Worker (`npm run dev` or a deployed URL).
 * Usage: BASE_URL=http://localhost:8787 TARGET_URL=https://example.com npm run smoke
 * Optional: SMOKE_AUTH=user:password when Basic auth is enabled.
 * Each capture consumes Browser Run time on the account behind the Worker.
 */
const BASE_URL = (process.env.BASE_URL || 'http://localhost:8787').replace(/\/$/, '');
const TARGET_URL = process.env.TARGET_URL || 'https://example.com';
const headers = {};
if (process.env.SMOKE_AUTH) headers.Authorization = `Basic ${Buffer.from(process.env.SMOKE_AUTH).toString('base64')}`;

let cookie = '';
async function request(path, init = {}) {
  const response = await fetch(`${BASE_URL}${path}`, { ...init, headers: { ...headers, ...(cookie && { Cookie: cookie }), ...init.headers } });
  const setCookie = response.headers.get('set-cookie');
  if (setCookie) cookie = setCookie.split(';')[0];
  return response;
}

function check(condition, message) {
  if (!condition) throw new Error(message);
  console.log(`✅ ${message}`);
}

async function main() {
  check((await request('/health')).ok, 'GET /health');
  check((await request('/ready')).ok, 'GET /ready');
  check((await request('/')).ok, 'GET / serves the app shell');

  for (const format of ['png', 'jpg', 'webp']) {
    const response = await request('/api/screenshot', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: TARGET_URL, width: 1280, height: 800, format, quality: 85, scale: 1, fullPage: true })
    });
    const body = await response.json();
    check(response.ok && body.success, `POST /api/screenshot (${format}) → ${body.data?.effectiveWidth}x${body.data?.effectiveHeight}, ${body.data?.sizeFormatted}, ${body.data?.durationMs} ms`);
    const view = await request(body.data.viewUrl);
    check(view.ok && view.headers.get('content-type').startsWith('image/'), `GET ${body.data.viewUrl}`);
    check((await request(`/api/history/${body.data.id}`, { method: 'DELETE' })).ok, `DELETE /api/history/${body.data.id}`);
  }

  const direct = await request(`/api/screenshot/direct?url=${encodeURIComponent(TARGET_URL)}&scale=1&fullPage=false`);
  check(direct.ok && direct.headers.get('content-type') === 'image/png', 'GET /api/screenshot/direct');
  const blocked = await request('/api/screenshot', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: 'http://169.254.169.254/' }) });
  check(blocked.status === 403, 'Private targets are refused');
  console.log('\n🎉 Smoke test passed');
}

main().catch((error) => {
  console.error(`❌ ${error.message}`);
  process.exit(1);
});
