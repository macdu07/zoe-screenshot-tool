export const TEST_SECRET = 'test-client-id-secret-0123456789abcdef';

export function fakeAssets() {
  const requests = [];
  return {
    requests,
    async fetch(request) {
      requests.push(new URL(request.url).pathname);
      return new Response('<!doctype html><html><body>Zoe</body></html>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    }
  };
}

export function baseEnv(overrides = {}) {
  return { CLIENT_ID_SECRET: TEST_SECRET, ASSETS: fakeAssets(), ...overrides };
}

export function basic(username, password) {
  return `Basic ${btoa(`${username}:${password}`)}`;
}

export function cookieFrom(response) {
  const header = response.headers.get('set-cookie') || '';
  return header.split(';')[0];
}
