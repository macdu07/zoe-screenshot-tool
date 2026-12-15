import { captureLibrary } from '../storage/capture-library.js';

const library = (c) => captureLibrary(c.env, c.get('config'));

function imageResponse(object, headers = {}) {
  return new Response(object.body, {
    headers: {
      'Content-Type': object.httpMetadata?.contentType || 'application/octet-stream',
      'Content-Length': String(object.size),
      ETag: object.httpEtag,
      ...headers
    }
  });
}

/** Unauthenticated readiness probe: checks storage only, never launches a browser. */
export function registerReadiness(app) {
  app.get('/ready', async (c) => {
    try {
      await library(c).ready();
      return c.json({ status: 'ready', browser: Boolean(c.env.BROWSER), timestamp: new Date().toISOString() });
    } catch (error) {
      console.error('Readiness check failed:', error);
      return c.json({ status: 'not_ready', error: 'Storage is unavailable' }, 503);
    }
  });
}

/** Image views stay at the legacy `/storage/screenshots/:filename` URL used by the client. */
export function registerImageViews(app) {
  app.get('/storage/screenshots/:filename', async (c) => {
    const object = await library(c).getImage(c.req.param('filename'));
    if (!object) return c.json({ success: false, code: 'NOT_FOUND', error: 'Screenshot not found' }, 404);
    return imageResponse(object, { 'Cache-Control': 'private, max-age=3600' });
  });
}

export function registerHistoryRoutes(api) {
  api.get('/history', async (c) => c.json({ success: true, data: await library(c).list(c.get('ownerId')) }));

  api.delete('/history', async (c) => {
    const result = await library(c).clear(c.get('ownerId'));
    return c.json({ success: true, deleted: result.deleted });
  });

  api.delete('/history/:id', async (c) => {
    const deleted = await library(c).delete(c.req.param('id'), c.get('ownerId'));
    if (deleted) return c.json({ success: true, message: 'Screenshot deleted' });
    return c.json({ success: false, error: 'Screenshot not found' }, 404);
  });

  api.get('/download/:filename', async (c) => {
    const filename = c.req.param('filename');
    const object = await library(c).getImage(filename);
    if (!object) return c.text('File not found', 404);
    return imageResponse(object, { 'Content-Disposition': `attachment; filename="${filename}"`, 'Cache-Control': 'no-store' });
  });
}
