import puppeteerWorkers from '@cloudflare/puppeteer';

const MAX_ATTEMPTS = 4;

export function isCapacityError(error) {
  return /\b429\b|too many|limit exceeded/i.test(error?.message || '');
}

/**
 * Opens Browser Run browsers, reusing idle sessions first. Reuse matters on the Workers Free plan,
 * which allows one new browser every 20 seconds. A session released moments ago can still be listed
 * as connected, so a capacity error on launch retries the reuse a few times before giving up.
 * Releasing disconnects so the session stays warm for `keepAliveMs`; `discard` closes it instead,
 * for sessions left in an unknown state.
 */
export function cloudflareBrowserProvider({
  binding,
  keepAliveMs,
  puppeteer = puppeteerWorkers,
  retryDelayMs = 2000,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
}) {
  async function reuseIdleSession() {
    let sessions = [];
    try { sessions = await puppeteer.sessions(binding); }
    catch (error) { console.warn('Could not list Browser Run sessions:', error.message); }
    for (const session of sessions.filter((candidate) => !candidate.connectionId)) {
      try { return await puppeteer.connect(binding, session.sessionId); }
      catch (error) { console.warn(`Could not connect to Browser Run session ${session.sessionId}:`, error.message); }
    }
    return null;
  }

  return {
    async open() {
      for (let attempt = 1; ; attempt++) {
        const reused = await reuseIdleSession();
        if (reused) return reused;
        try { return await puppeteer.launch(binding, { keep_alive: keepAliveMs }); }
        catch (error) {
          if (!isCapacityError(error) || attempt >= MAX_ATTEMPTS) throw error;
          console.warn(`Browser Run capacity reached (attempt ${attempt}/${MAX_ATTEMPTS}); retrying session reuse:`, error.message);
          await sleep(retryDelayMs);
        }
      }
    },
    async release(browser, { discard = false } = {}) {
      if (discard) await browser.close().catch(() => {});
      else await browser.disconnect().catch(() => {});
    }
  };
}
