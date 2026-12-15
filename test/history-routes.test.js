import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/worker.js';
import { captureLibrary } from '../src/storage/capture-library.js';
import { readConfig } from '../src/config.js';
import { resolveOwner } from '../src/http/owner-cookie.js';
import { cookieFrom, TEST_SECRET } from './helpers/env.js';
import { resetTables, startPlatform } from './helpers/platform.js';

const app = buildApp();
const platform = await startPlatform();
test.after(() => platform.dispose());
test.beforeEach(() => resetTables(platform.env));

const call = (path, init, env = platform.env) => app.fetch(new Request(`https://zoe.test${path}`, init), env);

async function visitor() {
  const cookie = cookieFrom(await call('/'));
  const { ownerId } = await resolveOwner(cookie, TEST_SECRET);
  return { cookie, ownerId };
}

let sequence = 0;
async function seed(ownerId, env = platform.env) {
  sequence += 1;
  const id = sequence.toString(16).padStart(24, '0');
  const filename = `screenshot-${id}.png`;
  const data = { id, url: `https://example.com/${sequence}`, filename, format: 'png', sizeBytes: 3, timestamp: new Date(Date.now() + sequence).toISOString(), downloadUrl: `/api/download/${filename}`, viewUrl: `/storage/screenshots/${filename}` };
  await captureLibrary(env, readConfig(env)).save({ ...data, ownerId }, new Uint8Array([sequence, 2, 3]));
  return data;
}

test('lists only the requesting owner captures, newest first', async () => {
  const alice = await visitor();
  const bob = await visitor();
  const first = await seed(alice.ownerId);
  const second = await seed(alice.ownerId);
  await seed(bob.ownerId);
  const response = await call('/api/history', { headers: { Cookie: alice.cookie } });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.success, true);
  assert.deepEqual(body.data.map((item) => item.id), [second.id, first.id]);
  assert.deepEqual(body.data[0], second);
});

test('evicts captures beyond HISTORY_LIMIT together with their images', async () => {
  const env = { ...platform.env, HISTORY_LIMIT: '2' };
  const owner = await visitor();
  const oldest = await seed(owner.ownerId, env);
  await seed(owner.ownerId, env);
  await seed(owner.ownerId, env);
  const body = await (await call('/api/history', { headers: { Cookie: owner.cookie } }, env)).json();
  assert.equal(body.data.length, 2);
  assert.ok(!body.data.some((item) => item.id === oldest.id));
  assert.equal(await platform.env.SCREENSHOTS.head(`screenshots/${oldest.filename}`), null);
});

test('deletes an owned capture and its image, but not another owner capture', async () => {
  const owner = await visitor();
  const stranger = await visitor();
  const capture = await seed(owner.ownerId);
  const denied = await call(`/api/history/${capture.id}`, { method: 'DELETE', headers: { Cookie: stranger.cookie } });
  assert.equal(denied.status, 404);
  assert.deepEqual(await denied.json(), { success: false, error: 'Screenshot not found' });
  const deleted = await call(`/api/history/${capture.id}`, { method: 'DELETE', headers: { Cookie: owner.cookie } });
  assert.equal(deleted.status, 200);
  assert.deepEqual(await deleted.json(), { success: true, message: 'Screenshot deleted' });
  assert.equal(await platform.env.SCREENSHOTS.head(`screenshots/${capture.filename}`), null);
});

test('clears only the requesting owner history', async () => {
  const owner = await visitor();
  const other = await visitor();
  await seed(owner.ownerId);
  await seed(owner.ownerId);
  const kept = await seed(other.ownerId);
  const response = await call('/api/history', { method: 'DELETE', headers: { Cookie: owner.cookie } });
  assert.deepEqual(await response.json(), { success: true, deleted: 2 });
  assert.deepEqual((await (await call('/api/history', { headers: { Cookie: owner.cookie } })).json()).data, []);
  assert.deepEqual((await (await call('/api/history', { headers: { Cookie: other.cookie } })).json()).data.map((item) => item.id), [kept.id]);
});

test('downloads a stored screenshot as an attachment', async () => {
  const owner = await visitor();
  const capture = await seed(owner.ownerId);
  const response = await call(`/api/download/${capture.filename}`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'image/png');
  assert.equal(response.headers.get('content-disposition'), `attachment; filename="${capture.filename}"`);
  assert.equal((await response.arrayBuffer()).byteLength, 3);
  const missing = await call('/api/download/screenshot-ffffffffffffffffffffffff.png');
  assert.equal(missing.status, 404);
  assert.equal(await missing.text(), 'File not found');
});

test('serves stored screenshots inline and rejects unknown names', async () => {
  const owner = await visitor();
  const capture = await seed(owner.ownerId);
  const response = await call(capture.viewUrl);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'image/png');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  for (const path of ['/storage/screenshots/screenshot-ffffffffffffffffffffffff.png', '/storage/screenshots/..%2Fsecret.png', '/storage/screenshots/history.json']) {
    assert.equal((await call(path)).status, 404, path);
  }
});

test('reports readiness from storage bindings without authentication', async () => {
  const ready = await call('/ready', {}, { ...platform.env, APP_USERNAME: 'admin', APP_PASSWORD: 'secret' });
  assert.equal(ready.status, 200);
  assert.equal((await ready.json()).status, 'ready');
  const broken = await call('/ready', {}, { ...platform.env, DB: { prepare() { throw new Error('down'); } } });
  assert.equal(broken.status, 503);
  assert.deepEqual(await broken.json(), { status: 'not_ready', error: 'Storage is unavailable' });
});

test('clears and evicts history with a bounded number of D1 statements', async () => {
  const owner = await visitor();
  for (let index = 0; index < 5; index++) await seed(owner.ownerId);
  const statements = [];
  const db = new Proxy(platform.env.DB, {
    get(target, property) {
      if (property === 'prepare') return (sql) => { statements.push(sql); return target.prepare(sql); };
      return typeof target[property] === 'function' ? target[property].bind(target) : target[property];
    }
  });
  const response = await call('/api/history', { method: 'DELETE', headers: { Cookie: owner.cookie } }, { ...platform.env, DB: db });
  assert.deepEqual(await response.json(), { success: true, deleted: 5 });
  assert.ok(statements.length <= 2, `${statements.length} statements: ${statements.join(' | ')}`);
  assert.equal((await platform.env.SCREENSHOTS.list()).objects.length, 0);
});
