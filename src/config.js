function intVar(value, fallback, min = 1) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed >= min ? parsed : fallback;
}

/**
 * Reads runtime configuration from Worker bindings (vars and secrets).
 * Defaults are sized for Workers memory and the 32 MiB CDP message cap.
 */
export function readConfig(env = {}) {
  return Object.freeze({
    maxOutputPixels: intVar(env.MAX_OUTPUT_PIXELS, 50_000_000),
    maxPageHeight: intVar(env.MAX_PAGE_HEIGHT, 30_000),
    maxScreenshotBytes: intVar(env.MAX_SCREENSHOT_BYTES, 20 * 1024 * 1024),
    navigationTimeoutMs: intVar(env.NAVIGATION_TIMEOUT_MS, 30_000),
    historyLimit: intVar(env.HISTORY_LIMIT, 30),
    browserKeepAliveMs: intVar(env.BROWSER_KEEP_ALIVE_MS, 60_000),
    corsOrigin: env.CORS_ORIGIN || '',
    appUsername: env.APP_USERNAME || '',
    appPassword: env.APP_PASSWORD || '',
    clientIdSecret: env.CLIENT_ID_SECRET || '',
    allowPrivateNetwork: String(env.ALLOW_PRIVATE_NETWORK) === 'true'
  });
}
