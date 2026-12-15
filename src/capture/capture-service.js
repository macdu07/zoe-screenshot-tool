import { QueueFullError, ResourceLimitError, UpstreamError } from '../errors.js';
import { isCapacityError } from './browser-session.js';
import { BANNER_KILLER_CSS, preparePageForCapture } from './page-preparation.js';
import { assertSafeTarget, isAllowedSubresource } from './url-policy.js';

const DESKTOP_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';
const MOBILE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1';
const WEBP_MAX_DIMENSION = 16383;

export function formatBytes(bytes, decimals = 2) {
  if (bytes === 0) return '0 Bytes';
  const k = 1024;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ['Bytes', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(dm))} ${sizes[i]}`;
}

function randomId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function normalizeCaptureOptions(options = {}) {
  const format = ['jpeg', 'jpg', 'webp'].includes((options.format || '').toLowerCase())
    ? options.format.toLowerCase() === 'jpg' ? 'jpeg' : options.format.toLowerCase()
    : 'png';
  return {
    width: Math.min(Math.max(parseInt(options.width, 10) || 1920, 320), 3840),
    height: Math.min(Math.max(parseInt(options.height, 10) || 1080, 240), 2160),
    fullPage: options.fullPage !== false && options.fullPage !== 'false',
    format,
    quality: format === 'png' ? undefined : Math.min(Math.max(parseInt(options.quality, 10) || 90, 10), 100),
    scale: Math.min(Math.max(parseFloat(options.scale) || 2, 1), 3),
    delay: Math.min(Math.max(parseInt(options.delay, 10) || 0, 0), 10000),
    blockBanners: options.blockBanners !== false && options.blockBanners !== 'false',
    waitAnimations: options.waitAnimations !== false && options.waitAnimations !== 'false',
    colorScheme: ['dark', 'light'].includes(options.colorScheme) ? options.colorScheme : 'no-preference',
    isMobile: options.isMobile === true || options.isMobile === 'true'
  };
}

async function openBrowser(browserProvider) {
  try { return await browserProvider.open(); }
  catch (error) {
    console.warn('Could not open a Browser Run session:', error.message);
    if (isCapacityError(error)) throw new QueueFullError();
    throw new UpstreamError('Could not start a browser session', { cause: error });
  }
}

async function navigate(page, url, timeoutMs) {
  let navigationResponse;
  try {
    navigationResponse = await page.goto(url, { waitUntil: ['domcontentloaded', 'networkidle2'], timeout: timeoutMs });
  } catch (firstError) {
    // Fallback navigation with domcontentloaded if networkidle2 times out on dynamic sites
    if (!page.isClosed()) {
      try {
        navigationResponse = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: Math.min(timeoutMs, 10_000) });
      } catch (secondError) {
        const timeout = /timeout/i.test(`${firstError.message} ${secondError.message}`);
        throw new UpstreamError(timeout ? 'Target website did not load before the timeout' : 'Could not load target website', { timeout, cause: secondError });
      }
    }
  }
  if (!navigationResponse) throw new UpstreamError('Target website did not return a response');
  if (navigationResponse.status() >= 400) throw new UpstreamError(`Target website returned HTTP ${navigationResponse.status()}`);
}

/**
 * Captures a screenshot with Browser Run. Persists it through `library` when `persist` is true.
 * Returns `{ data, bytes }`, where `data` is the public capture record.
 */
export async function captureScreenshot(rawOptions, { browserProvider, library, config, fetchImpl, ownerId, persist = true }) {
  const startTime = Date.now();
  const url = await assertSafeTarget(rawOptions.url, { allowPrivate: config.allowPrivateNetwork, fetchImpl });
  const { width, height, fullPage, format, quality, scale, delay, blockBanners, waitAnimations, colorScheme, isMobile } = normalizeCaptureOptions(rawOptions);

  const browser = await openBrowser(browserProvider);
  let context;
  try {
    context = await browser.createBrowserContext();
    const page = await context.newPage();

    await page.setRequestInterception(true);
    page.on('request', async (request) => {
      if (isAllowedSubresource(request.url(), { allowPrivate: config.allowPrivateNetwork })) return request.continue().catch(() => {});
      return request.abort('blockedbyclient').catch(() => {});
    });

    await page.setUserAgent(isMobile ? MOBILE_UA : DESKTOP_UA);
    await page.setViewport({ width, height, deviceScaleFactor: scale, isMobile, hasTouch: isMobile });
    if (colorScheme !== 'no-preference') await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: colorScheme }]);
    await page.setExtraHTTPHeaders({
      'Accept-Language': 'en-US,en;q=0.9,es;q=0.8',
      'Sec-Ch-Ua': '"Chromium";v="122", "Not(A:Brand";v="24", "Google Chrome";v="122"',
      'Sec-Ch-Ua-Mobile': isMobile ? '?1' : '?0',
      'Sec-Ch-Ua-Platform': isMobile ? '"iOS"' : '"macOS"'
    });

    await navigate(page, url, config.navigationTimeoutMs);

    if (blockBanners) await page.addStyleTag({ content: BANNER_KILLER_CSS }).catch(() => {});
    await preparePageForCapture(page, { fullPage, delay, waitAnimations });

    const dimensions = await page.evaluate(() => ({
      scrollWidth: Math.max(document.body.scrollWidth, document.documentElement.scrollWidth, window.innerWidth),
      scrollHeight: Math.max(document.body.scrollHeight, document.documentElement.scrollHeight, window.innerHeight)
    }));

    const effectiveWidth = Math.round((fullPage ? dimensions.scrollWidth : width) * scale);
    const effectiveHeight = Math.round((fullPage ? dimensions.scrollHeight : height) * scale);
    if (dimensions.scrollHeight > config.maxPageHeight) throw new ResourceLimitError(`Page height exceeds the ${config.maxPageHeight}px limit`);
    if (effectiveWidth * effectiveHeight > config.maxOutputPixels) throw new ResourceLimitError('Rendered screenshot exceeds the configured pixel limit');

    let finalFormat = format;
    if (finalFormat === 'webp' && (effectiveHeight > WEBP_MAX_DIMENSION || effectiveWidth > WEBP_MAX_DIMENSION)) {
      console.warn(`Dimensions (${effectiveWidth}x${effectiveHeight}) exceed WebP limit of ${WEBP_MAX_DIMENSION}px. Auto-fallback to JPEG.`);
      finalFormat = 'jpeg';
    }

    const screenshotOptions = { type: finalFormat, fullPage };
    if (finalFormat === 'jpeg' || finalFormat === 'webp') screenshotOptions.quality = quality;
    const bytes = await page.screenshot(screenshotOptions);
    if (bytes.length > config.maxScreenshotBytes) throw new ResourceLimitError('Screenshot exceeds the configured file-size limit');

    const id = randomId();
    const fileExtension = finalFormat === 'jpeg' ? 'jpg' : finalFormat;
    const filename = `screenshot-${id}.${fileExtension}`;
    const data = {
      id,
      url,
      filename,
      width: fullPage ? dimensions.scrollWidth : width,
      height: fullPage ? dimensions.scrollHeight : height,
      effectiveWidth,
      effectiveHeight,
      scale,
      format: fileExtension,
      quality: finalFormat === 'png' ? 100 : quality,
      fullPage,
      sizeBytes: bytes.length,
      sizeFormatted: formatBytes(bytes.length),
      durationMs: Date.now() - startTime,
      timestamp: new Date().toISOString(),
      downloadUrl: persist ? `/api/download/${filename}` : null,
      viewUrl: persist ? `/storage/screenshots/${filename}` : null
    };
    if (persist) await library.save({ ...data, ownerId }, bytes);
    return { data, bytes };
  } finally {
    let discard = false;
    try { await context?.close(); }
    catch (error) {
      console.warn('Could not close browser context; discarding the session:', error.message);
      discard = true;
    }
    await browserProvider.release(browser, { discard });
  }
}
