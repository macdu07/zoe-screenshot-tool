import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/http/app.js';
import { baseEnv, basic, cookieFrom } from './helpers/env.js';

const app = createApp();
const call = (path, env, init) => app.fetch(new Request(`https://zoe.test${path}`, init), env);

test('reports liveness on /health without authentication', async () => {
  const response = await call('/health', baseEnv({ APP_USERNAME: 'admin', APP_PASSWORD: 'secret' }));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).status, 'ok');
});

test('serves the application shell through static assets for deep paths', async () => {
  const env = baseEnv();
  const response = await call('/some/deep/path', env);
  assert.equal(response.status, 200);
  assert.match(await response.text(), /<html/i);
  assert.deepEqual(env.ASSETS.requests, ['/some/deep/path']);
});

test('adds security headers to asset responses', async () => {
  const response = await call('/', baseEnv());
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
});

test('requires basic credentials for the shell when both are configured', async () => {
  const env = baseEnv({ APP_USERNAME: 'admin', APP_PASSWORD: 'secret' });
  const denied = await call('/', env);
  assert.equal(denied.status, 401);
  assert.match(denied.headers.get('www-authenticate'), /^Basic realm="Zoe Screenshot"/);
  const wrong = await call('/', env, { headers: { Authorization: basic('admin', 'wrong') } });
  assert.equal(wrong.status, 401);
  const allowed = await call('/', env, { headers: { Authorization: basic('admin', 'secret') } });
  assert.equal(allowed.status, 200);
});

test('leaves basic authentication disabled without complete credentials', async () => {
  const response = await call('/', baseEnv({ APP_USERNAME: 'admin' }));
  assert.equal(response.status, 200);
});

test('issues a signed HttpOnly owner cookie to new visitors and keeps a valid one', async () => {
  const env = baseEnv();
  const first = await call('/', env);
  const setCookie = first.headers.get('set-cookie');
  assert.match(setCookie, /^zoe_client=[a-f0-9]{32}\.[\w-]+; Max-Age=31536000; Path=\/; HttpOnly; SameSite=Lax; Secure$/);
  const second = await call('/', env, { headers: { Cookie: `other=1; ${cookieFrom(first)}` } });
  assert.equal(second.headers.get('set-cookie'), null);
});

test('replaces a tampered owner cookie', async () => {
  const env = baseEnv();
  const first = await call('/', env);
  const [name, token] = cookieFrom(first).split('=');
  const id = decodeURIComponent(token).split('.')[0];
  const tampered = await call('/', env, { headers: { Cookie: `${name}=${encodeURIComponent(`${id}.invalid`)}` } });
  const replaced = cookieFrom(tampered);
  assert.ok(replaced.startsWith('zoe_client='));
  assert.notEqual(decodeURIComponent(replaced.split('=')[1]).split('.')[0], id);
});

test('omits the Secure cookie flag on plain HTTP local development', async () => {
  const response = await app.fetch(new Request('http://localhost:8787/'), baseEnv());
  assert.doesNotMatch(response.headers.get('set-cookie'), /Secure/);
});

test('fails closed when CLIENT_ID_SECRET is missing', async () => {
  const response = await call('/', baseEnv({ CLIENT_ID_SECRET: '' }));
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), { success: false, code: 'MISCONFIGURED', error: 'Server is not configured' });
});

test('answers CORS preflight requests before basic authentication', async () => {
  const env = baseEnv({ APP_USERNAME: 'admin', APP_PASSWORD: 'secret', CORS_ORIGIN: 'https://x.example' });
  const response = await call('/api/screenshot', env, { method: 'OPTIONS', headers: { Origin: 'https://x.example', 'Access-Control-Request-Method': 'POST' } });
  assert.equal(response.status, 204);
  assert.equal(response.headers.get('access-control-allow-origin'), 'https://x.example');
  const other = await call('/api/screenshot', env, { method: 'OPTIONS', headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' } });
  assert.equal(other.headers.get('access-control-allow-origin'), null);
});
