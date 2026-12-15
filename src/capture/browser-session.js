import puppeteerWorkers from '@cloudflare/puppeteer';

/**
 * Opens Browser Run browsers, reusing idle sessions first. Reuse matters on the Workers Free plan,
 * which allows one new browser every 20 seconds. Releasing disconnects so the session stays warm
 * for `keepAliveMs`; `discard` closes it instead, for sessions left in an unknown state.
 */
export function cloudflareBrowserProvider({ binding, keepAliveMs, puppeteer = puppeteerWorkers }) {
  return {
    async open() {
      let sessions = [];
      try { sessions = await puppeteer.sessions(binding); }
      catch (error) { console.warn('Could not list Browser Run sessions:', error.message); }
      for (const session of sessions.filter((candidate) => !candidate.connectionId)) {
        try { return await puppeteer.connect(binding, session.sessionId); }
        catch { /* Another request took this session first; try the next one. */ }
      }
      return puppeteer.launch(binding, { keep_alive: keepAliveMs });
    },
    async release(browser, { discard = false } = {}) {
      if (discard) await browser.close().catch(() => {});
      else await browser.disconnect().catch(() => {});
    }
  };
}
