import test from 'node:test';
import assert from 'node:assert/strict';
import { cloudflareBrowserProvider } from '../src/capture/browser-session.js';

function fakePuppeteer({ sessions = [], failingConnections = [] } = {}) {
  const calls = [];
  const browser = (label) => ({ label, async disconnect() { calls.push(`disconnect ${label}`); }, async close() { calls.push(`close ${label}`); } });
  return {
    calls,
    api: {
      async sessions(binding) { calls.push(`sessions ${binding}`); return sessions; },
      async connect(binding, sessionId) {
        calls.push(`connect ${sessionId}`);
        if (failingConnections.includes(sessionId)) throw new Error('session busy');
        return browser(sessionId);
      },
      async launch(binding, options) { calls.push(`launch ${options.keep_alive}`); return browser('new'); }
    }
  };
}

test('reuses an idle Browser Run session before launching a new browser', async () => {
  const { api, calls } = fakePuppeteer({ sessions: [{ sessionId: 'busy', connectionId: 'c1' }, { sessionId: 'idle-a' }, { sessionId: 'idle-b' }], failingConnections: ['idle-a'] });
  const provider = cloudflareBrowserProvider({ binding: 'BROWSER', keepAliveMs: 60_000, puppeteer: api });
  const browser = await provider.open();
  assert.equal(browser.label, 'idle-b');
  await provider.release(browser);
  assert.deepEqual(calls, ['sessions BROWSER', 'connect idle-a', 'connect idle-b', 'disconnect idle-b']);
});

test('launches a kept-alive browser when no idle session exists', async () => {
  const { api, calls } = fakePuppeteer({ sessions: [{ sessionId: 'busy', connectionId: 'c1' }] });
  const provider = cloudflareBrowserProvider({ binding: 'BROWSER', keepAliveMs: 60_000, puppeteer: api });
  assert.equal((await provider.open()).label, 'new');
  assert.deepEqual(calls, ['sessions BROWSER', 'launch 60000']);
});

test('launches a browser when listing sessions fails', async () => {
  const { api, calls } = fakePuppeteer();
  api.sessions = async () => { throw new Error('unavailable'); };
  const provider = cloudflareBrowserProvider({ binding: 'BROWSER', keepAliveMs: 60_000, puppeteer: api });
  assert.equal((await provider.open()).label, 'new');
  assert.deepEqual(calls, ['launch 60000']);
});

test('closes instead of keeping a session that must be discarded', async () => {
  const { api, calls } = fakePuppeteer();
  const provider = cloudflareBrowserProvider({ binding: 'BROWSER', keepAliveMs: 60_000, puppeteer: api });
  await provider.release(await provider.open(), { discard: true });
  assert.deepEqual(calls, ['sessions BROWSER', 'launch 60000', 'close new']);
});

test('retries reuse after a capacity error while a released session is still marked connected', async () => {
  const calls = [];
  const listings = [[{ sessionId: 'warm', connectionId: 'stale' }], [{ sessionId: 'warm' }]];
  const api = {
    async sessions() { calls.push('sessions'); return listings.shift() ?? []; },
    async connect(binding, sessionId) { calls.push(`connect ${sessionId}`); return { label: sessionId }; },
    async launch() { calls.push('launch'); throw new Error('Unable to create new browser: code: 429: message: Rate limit exceeded'); }
  };
  const waits = [];
  const provider = cloudflareBrowserProvider({ binding: 'BROWSER', keepAliveMs: 60_000, puppeteer: api, retryDelayMs: 1500, sleep: async (ms) => { waits.push(ms); } });
  assert.equal((await provider.open()).label, 'warm');
  assert.deepEqual(calls, ['sessions', 'launch', 'sessions', 'connect warm']);
  assert.deepEqual(waits, [1500]);
});

test('gives up with the capacity error after the retry budget', async () => {
  let launches = 0;
  const api = {
    async sessions() { return []; },
    async connect() { throw new Error('unused'); },
    async launch() { launches += 1; throw new Error('Unable to create new browser: code: 429'); }
  };
  const provider = cloudflareBrowserProvider({ binding: 'BROWSER', keepAliveMs: 60_000, puppeteer: api, sleep: async () => {} });
  await assert.rejects(provider.open(), /429/);
  assert.equal(launches, 4);
});

test('does not retry launch errors unrelated to capacity', async () => {
  let launches = 0;
  const api = { async sessions() { return []; }, async connect() {}, async launch() { launches += 1; throw new Error('binding misconfigured'); } };
  const provider = cloudflareBrowserProvider({ binding: 'BROWSER', keepAliveMs: 60_000, puppeteer: api, sleep: async () => {} });
  await assert.rejects(provider.open(), /binding misconfigured/);
  assert.equal(launches, 1);
});
