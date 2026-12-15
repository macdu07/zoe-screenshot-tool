import { createApp } from './http/app.js';
import { registerHistoryRoutes, registerImageViews, registerReadiness } from './http/history-routes.js';

export function buildApp() {
  return createApp({
    registerOperational: registerReadiness,
    registerProtected: registerImageViews,
    registerApi: (api) => {
      registerHistoryRoutes(api);
    }
  });
}

const app = buildApp();

export default {
  fetch: app.fetch
};
