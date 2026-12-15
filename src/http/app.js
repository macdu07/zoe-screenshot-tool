import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { readConfig } from '../config.js';
import { AppError } from '../errors.js';
import { hasValidBasicCredentials } from './basic-auth.js';
import { ownerCookieHeader, resolveOwner } from './owner-cookie.js';

function errorBody(error) {
  return { success: false, code: error.code || 'INTERNAL_ERROR', error: error.message || 'Internal server error' };
}

function corsOptions(corsOrigin) {
  const allowed = new Set(corsOrigin.split(',').map((value) => value.trim()).filter(Boolean));
  return { origin: (origin) => (allowed.has(origin) ? origin : null) };
}

/**
 * Builds the Worker HTTP application. `registerOperational` adds unauthenticated probes,
 * `registerProtected` adds authenticated non-API routes and `registerApi` adds routes under `/api`.
 */
export function createApp({ registerApi = () => {}, registerOperational = () => {}, registerProtected = () => {} } = {}) {
  const app = new Hono();

  app.use('*', async (c, next) => {
    c.set('config', readConfig(c.env));
    await next();
    c.res = new Response(c.res.body, c.res);
    c.res.headers.set('X-Content-Type-Options', 'nosniff');
    c.res.headers.set('Referrer-Policy', 'no-referrer');
  });

  app.use('*', async (c, next) => {
    const { corsOrigin } = c.get('config');
    if (!corsOrigin) return next();
    return cors(corsOptions(corsOrigin))(c, next);
  });

  app.get('/health', (c) => c.json({ status: 'ok', timestamp: new Date().toISOString() }));
  registerOperational(app);

  app.use('*', async (c, next) => {
    const config = c.get('config');
    if (!config.clientIdSecret) return c.json({ success: false, code: 'MISCONFIGURED', error: 'Server is not configured' }, 500);
    if (!hasValidBasicCredentials(c.req.header('Authorization'), config.appUsername, config.appPassword)) {
      c.header('WWW-Authenticate', 'Basic realm="Zoe Screenshot", charset="UTF-8"');
      return c.text('Authentication required', 401);
    }
    const owner = await resolveOwner(c.req.header('Cookie'), config.clientIdSecret);
    c.set('ownerId', owner.ownerId);
    await next();
    if (owner.isNew) {
      c.res = new Response(c.res.body, c.res);
      c.res.headers.append('Set-Cookie', ownerCookieHeader(owner.token, { secure: new URL(c.req.url).protocol === 'https:' }));
    }
  });

  registerProtected(app);

  const api = new Hono();
  registerApi(api);
  app.route('/api', api);

  app.all('*', (c) => c.env.ASSETS.fetch(c.req.raw));

  app.onError((error, c) => {
    if (!(error instanceof AppError) || error.status >= 500) console.error(error);
    const status = error instanceof AppError ? error.status : 500;
    return c.json(errorBody(error instanceof AppError ? error : {}), status);
  });

  return app;
}
