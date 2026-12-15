import { bodyLimit } from 'hono/body-limit';
import { captureScreenshot } from '../capture/capture-service.js';
import { captureLibrary } from '../storage/capture-library.js';

const MAX_BODY_BYTES = 64 * 1024;
const PAYLOAD_TOO_LARGE = { success: false, code: 'PAYLOAD_TOO_LARGE', error: 'Request body is too large' };
const MIME_TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };
const RATE_LIMITED = { success: false, code: 'RATE_LIMITED', error: 'Too many capture requests. Please try again later.' };

async function captureRateLimit(c, next) {
  const limiter = c.env.CAPTURE_RATE_LIMITER;
  if (!limiter) {
    console.warn('CAPTURE_RATE_LIMITER binding is missing; captures are not rate limited.');
    return next();
  }
  const { success } = await limiter.limit({ key: c.req.header('CF-Connecting-IP') || 'unknown' });
  if (!success) return c.json(RATE_LIMITED, 429);
  return next();
}

/**
 * Capture endpoints. `browserProvider(env, config)` returns the browser session provider;
 * `fetchImpl` performs DNS-over-HTTPS lookups for the target URL policy.
 */
export function registerCaptureRoutes(api, { browserProvider, fetchImpl }) {
  const dependencies = (c, persist) => {
    const config = c.get('config');
    return { browserProvider: browserProvider(c.env, config), library: captureLibrary(c.env, config), config, fetchImpl, ownerId: c.get('ownerId'), persist };
  };

  api.post('/screenshot', bodyLimit({ maxSize: MAX_BODY_BYTES, onError: (c) => c.json(PAYLOAD_TOO_LARGE, 413) }), captureRateLimit, async (c) => {
    let body = {};
    const contentType = c.req.header('Content-Type') || '';
    try {
      if (contentType.includes('application/json')) body = (await c.req.json()) ?? {};
      else if (contentType.includes('application/x-www-form-urlencoded')) body = await c.req.parseBody();
    } catch { body = {}; }
    const {
      url, width, height, format = 'png', quality = 90, fullPage = true, scale = 2, delay = 0,
      blockBanners = true, waitAnimations = true, colorScheme = 'no-preference', isMobile = false
    } = body;
    if (!url) return c.json({ success: false, error: 'Website URL is required' }, 400);

    try {
      const { data } = await captureScreenshot({
        url,
        width: parseInt(width, 10),
        height: parseInt(height, 10),
        format,
        quality: parseInt(quality, 10),
        fullPage: fullPage === true || fullPage === 'true',
        scale: parseFloat(scale) || 2,
        delay: parseInt(delay, 10) || 0,
        blockBanners: blockBanners === true || blockBanners === 'true',
        waitAnimations: waitAnimations === true || waitAnimations === 'true',
        colorScheme,
        isMobile: isMobile === true || isMobile === 'true'
      }, dependencies(c, true));
      return c.json({ success: true, data });
    } catch (error) {
      console.error('Screenshot capture failed:', error);
      return c.json({ success: false, code: error.code || 'CAPTURE_FAILED', error: error.message || 'Failed to capture website screenshot' }, error.status || 500);
    }
  });

  api.get('/screenshot/direct', captureRateLimit, async (c) => {
    const {
      url, width = 1920, height = 1080, format = 'png', quality = 90, fullPage = 'true', scale = 2, delay = 0,
      blockBanners = 'true', waitAnimations = 'true', colorScheme = 'no-preference', isMobile = 'false'
    } = c.req.query();
    if (!url) return c.text('Missing "url" parameter', 400);

    try {
      const { data, bytes } = await captureScreenshot({
        url,
        width: parseInt(width, 10),
        height: parseInt(height, 10),
        format,
        quality: parseInt(quality, 10),
        fullPage: fullPage === 'true',
        scale: parseFloat(scale) || 2,
        delay: parseInt(delay, 10) || 0,
        blockBanners: blockBanners === 'true',
        waitAnimations: waitAnimations === 'true',
        colorScheme,
        isMobile: isMobile === 'true'
      }, dependencies(c, false));
      return new Response(bytes, {
        headers: { 'Content-Type': MIME_TYPES[data.format] || 'image/png', 'Content-Length': String(bytes.length), 'Cache-Control': 'no-store' }
      });
    } catch (error) {
      console.error('Direct capture failed:', error);
      return c.text(`Failed to capture screenshot: ${error.message}`, error.status || 500);
    }
  });
}
