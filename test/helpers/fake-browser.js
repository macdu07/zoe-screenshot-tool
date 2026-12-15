/**
 * Minimal stand-in for the Puppeteer surface the capture service uses.
 * `scenario` controls navigation status, rendered size, screenshot bytes and failures.
 */
export function fakeBrowserProvider(scenario = {}) {
  const state = { opened: 0, released: 0, contextsClosed: 0, requestHandler: null, gotoUrls: [], screenshotOptions: null, userAgent: null, viewport: null };
  const page = {
    async setRequestInterception() {},
    on(event, handler) { if (event === 'request') state.requestHandler = handler; },
    async setUserAgent(userAgent) { state.userAgent = userAgent; },
    async setViewport(viewport) { state.viewport = viewport; },
    async emulateMediaFeatures(features) { state.mediaFeatures = features; },
    async setExtraHTTPHeaders() {},
    async goto(url) {
      state.gotoUrls.push(url);
      if (scenario.gotoError) throw scenario.gotoError;
      return { status: () => scenario.status ?? 200 };
    },
    isClosed: () => false,
    async addStyleTag() {},
    async evaluate() {
      return { scrollWidth: scenario.scrollWidth ?? state.viewport.width, scrollHeight: scenario.scrollHeight ?? 2000 };
    },
    async screenshot(options) {
      state.screenshotOptions = options;
      return scenario.bytes ?? new Uint8Array([137, 80, 78, 71]);
    }
  };
  const browser = {
    async createBrowserContext() {
      return { newPage: async () => page, close: async () => { if (scenario.contextCloseError) throw scenario.contextCloseError; state.contextsClosed += 1; } };
    }
  };
  return {
    state,
    async open() {
      if (scenario.openError) throw scenario.openError;
      state.opened += 1;
      return browser;
    },
    async release(browser, { discard = false } = {}) { state.released += 1; if (discard) state.discarded = (state.discarded ?? 0) + 1; }
  };
}

export function fakeRateLimiter({ allow = true } = {}) {
  const keys = [];
  return { keys, async limit({ key }) { keys.push(key); return { success: allow }; } };
}
