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
/** Sends a request and always reads the whole body, so no connection is left open. */
async function request(path, init = {}) {
  const response = await fetch(`${BASE_URL}${path}`, { ...init, headers: { ...headers, ...(cookie && { Cookie: cookie }), ...init.headers } });
  const setCookie = response.headers.get('set-cookie');
  if (setCookie) cookie = setCookie.split(';')[0];
  const bytes = new Uint8Array(await response.arrayBuffer());
  const text = () => new TextDecoder().decode(bytes);
  return {
    ok: response.ok,
    status: response.status,
    contentType: response.headers.get('content-type') || '',
    bytes,
    text,
    json: () => { try { return JSON.parse(text()); } catch { return {}; } }
  };
}

function describeFailure(response) {
  const body = response.json();
  return `HTTP ${response.status}${body.code ? ` ${body.code}` : ''}${body.error ? `: ${body.error}` : ''}`;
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
    const body = response.json();
    if (!response.ok || !body.success) throw new Error(`POST /api/screenshot (${format}) failed: ${describeFailure(response)}`);
    check(true, `POST /api/screenshot (${format}) → ${body.data.effectiveWidth}x${body.data.effectiveHeight}, ${body.data.sizeFormatted}, ${body.data.durationMs} ms`);
    const view = await request(body.data.viewUrl);
    check(view.ok && view.contentType.startsWith('image/') && view.bytes.length > 0, `GET ${body.data.viewUrl}`);
    check((await request(`/api/history/${body.data.id}`, { method: 'DELETE' })).ok, `DELETE /api/history/${body.data.id}`);
  }

  const direct = await request(`/api/screenshot/direct?url=${encodeURIComponent(TARGET_URL)}&scale=1&fullPage=false`);
  if (!direct.ok) throw new Error(`GET /api/screenshot/direct failed: HTTP ${direct.status} ${direct.text().slice(0, 200)}`);
  check(direct.contentType === 'image/png' && direct.bytes.length > 0, 'GET /api/screenshot/direct');
  const blocked = await request('/api/screenshot', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: 'http://169.254.169.254/' }) });
  check(blocked.status === 403, 'Private targets are refused');
  console.log('\n🎉 Smoke test passed');
}

// Exit explicitly: a lingering keep-alive connection must not keep the process running.
main().then(() => process.exit(0), (error) => {
  console.error(`❌ ${error.message}`);
  process.exit(1);
});
