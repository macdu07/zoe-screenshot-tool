import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';

async function withServer(run) {
  const server = createApp().listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try { await run(base); }
  finally { await new Promise((resolve) => server.close(resolve)); }
}

test('serves the application shell for deep client-side paths', async () => {
  await withServer(async (base) => {
    const response = await fetch(`${base}/some/deep/path`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /text\/html/);
    assert.match(await response.text(), /<html/i);
  });
});

test('rejects a capture request without a body as a missing URL', async () => {
  await withServer(async (base) => {
    const response = await fetch(`${base}/api/screenshot`, { method: 'POST' });
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { success: false, error: 'Website URL is required' });
  });
});

test('reports liveness on /health', async () => {
  await withServer(async (base) => {
    const response = await fetch(`${base}/health`);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).status, 'ok');
  });
});
