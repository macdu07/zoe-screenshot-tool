import { cloudflareBrowserProvider } from './capture/browser-session.js';
import { createApp } from './http/app.js';
import { registerCaptureRoutes } from './http/capture-routes.js';
import { registerHistoryRoutes, registerImageViews, registerReadiness } from './http/history-routes.js';

const defaultBrowserProvider = (env, config) => cloudflareBrowserProvider({ binding: env.BROWSER, keepAliveMs: config.browserKeepAliveMs });

/**
 * Composes the Worker. Tests inject `browserProvider` and `fetchImpl` (DNS over HTTPS) to run without Browser Run.
 */
export function buildApp({ browserProvider, fetchImpl = (...args) => fetch(...args) } = {}) {
  const providerFor = browserProvider ? () => browserProvider : defaultBrowserProvider;
  return createApp({
    registerOperational: registerReadiness,
    registerProtected: registerImageViews,
    registerApi: (api) => {
      registerCaptureRoutes(api, { browserProvider: providerFor, fetchImpl });
      registerHistoryRoutes(api);
    }
  });
}

const app = buildApp();

export default {
  fetch: app.fetch
};
