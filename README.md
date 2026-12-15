# Zoe Screenshot

A high-performance, pixel-perfect website screenshot tool and API. Runs on **Cloudflare Workers** with **Hono**, **Browser Run** (Puppeteer), **R2**, and **D1**.

![App Preview](public/preview.png)

## Features

- **Installable PWA**: Install Zoe Screenshot on desktop, Android, iPhone, or iPad with standalone display and an offline-ready application shell.
- **Full-Page & Viewport Modes**: Capture the entire scrollable height or only the above-the-fold viewport.
- **Multiple Formats**: Export in **PNG** (lossless), **JPG** (customizable quality), and **WEBP** (modern, ultra-lightweight).
- **High-Resolution / Retina (1x, 2x, 3x)**: Crisp, razor-sharp output scaling (`deviceScaleFactor: 2` or `3`).
- **Device Presets**:
  - **Desktop**: 1920×1080 (FHD), 1440×900, 1280×800
  - **Tablet**: 820×1180 (iPad Air), 1024×1366 (iPad Pro)
  - **Mobile**: 393×852 (iPhone 15 Pro), 412×915 (Pixel), 375×667
  - **Custom**: Any user-defined width and height
- **Smart Auto-Scroll**: Scrolls through the page to trigger all lazy-loaded images, SVG animations, and web fonts before capturing.
- **Ad & Cookie Banner Removal**: Automatically injects stealth rules to eliminate GDPR overlays, OneTrust banners, and sticky ads.
- **Color Scheme Emulation**: Emulate Light or Dark mode (`prefers-color-scheme`).
- **Interactive Web App**:
  - Zoom in/out, fit to screen, actual size (100%).
  - One-click copy image directly to clipboard.
  - Direct download menu.
  - Recent screenshots gallery with click-to-load and deletion.
  - Quick demo shortcuts (`stripe.com`, `apple.com`, `github.com`, `vercel.com`).
- **Direct Streaming API**: Stream screenshots directly via URL parameters.

---

## Quick Start

Requires Node.js 22.19 or later (Wrangler 4) and Google Chrome installed locally: `wrangler dev` runs Browser Run against a local Chrome.

### 1. Install dependencies
```bash
npm install
```

### 2. Configure local secrets
Create a `.dev.vars` file (ignored by git):
```bash
CLIENT_ID_SECRET=replace-with-a-long-random-value
# Optional HTTP Basic authentication (enabled only when both are set)
# APP_USERNAME=admin
# APP_PASSWORD=a-long-random-password
```

### 3. Create the local database and start the Worker
```bash
npm run db:migrate:local
npm run dev
```
The application will be live at `http://localhost:8787`.

---

## API Reference

### 1. Capture Screenshot (JSON Response)
`POST /api/screenshot`

#### Request Body (JSON):
```json
{
  "url": "https://stripe.com",
  "width": 1920,
  "height": 1080,
  "format": "webp",
  "quality": 85,
  "fullPage": true,
  "scale": 2,
  "delay": 1000,
  "blockBanners": true,
  "colorScheme": "dark",
  "isMobile": false
}
```

#### Response (JSON):
```json
{
  "success": true,
  "data": {
    "id": "3e86aef4a4bbf2fac494245b",
    "url": "https://stripe.com/",
    "filename": "screenshot-3e86aef4a4bbf2fac494245b.webp",
    "width": 1920,
    "height": 4820,
    "effectiveWidth": 3840,
    "effectiveHeight": 9640,
    "scale": 2,
    "format": "webp",
    "quality": 85,
    "fullPage": true,
    "sizeBytes": 421000,
    "sizeFormatted": "411.13 KB",
    "durationMs": 3450,
    "downloadUrl": "/api/download/screenshot-3e86aef4a4bbf2fac494245b.webp",
    "viewUrl": "/storage/screenshots/screenshot-3e86aef4a4bbf2fac494245b.webp"
  }
}
```

---

### 2. Direct Streaming Image API
`GET /api/screenshot/direct`

Embed screenshots directly into `<img>` tags or download instantly:

```html
<img src="http://localhost:8787/api/screenshot/direct?url=https://github.com&format=webp&scale=2&fullPage=true" alt="GitHub Screenshot" />
```

#### Query Parameters:
| Parameter | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `url` | String | **Required** | Target website URL (e.g. `https://apple.com`) |
| `format` | String | `png` | Image format: `png`, `jpg`, `webp` |
| `quality` | Number | `90` | Image compression quality (1-100, for JPG/WEBP) |
| `fullPage` | Boolean | `true` | Capture full scrollable page (`true` / `false`) |
| `scale` | Number | `2` | Device pixel ratio: `1` (standard), `2` (Retina), `3` (Ultra HD) |
| `width` | Number | `1920` | Viewport width in pixels |
| `height` | Number | `1080` | Viewport height in pixels |
| `delay` | Number | `0` | Extra wait time in milliseconds before snapshot |
| `blockBanners` | Boolean | `true` | Strip cookie notices & GDPR banners (`true` / `false`) |
| `colorScheme` | String | `no-preference` | `dark`, `light`, or `no-preference` |
| `isMobile` | Boolean | `false` | Emulate mobile touch & mobile User-Agent |

---

### 3. Recent History
`GET /api/history` - Returns list of recent captures.  
`DELETE /api/history` - Deletes all captures of the current browser.  
`DELETE /api/history/:id` - Deletes a capture and its image.  
`GET /api/download/:filename` - Downloads a stored screenshot as an attachment.

Capture endpoints are rate limited per client IP and return `429 RATE_LIMITED` when exceeded.

---

## Testing

```bash
npm test
```
The suite is deterministic: it uses local D1/R2 bindings from `wrangler` (`getPlatformProxy`) and a fake browser, so it needs no Internet access, Chrome, or Cloudflare account.

End-to-end smoke test against a running Worker (local or deployed):
```bash
BASE_URL=http://localhost:8787 npm run smoke
# Deployed with Basic auth: BASE_URL=https://zoe.example.com SMOKE_AUTH=user:password npm run smoke
```
Each smoke run performs real captures and consumes Browser Run time.

---

## Deploy to Cloudflare

Production deploys run automatically with **Workers Builds** on every push to `main` (deploy command `npx wrangler deploy`). The Worker is `zoe-screenshot-tool`; the D1 database `zoe-screenshot`, the R2 bucket `zoe-screenshots` and the `CLIENT_ID_SECRET` secret already exist. Database migrations are not applied by the build: run `npm run db:migrate:remote` before pushing a change that adds one. The project uses npm only (`package-lock.json`); do not add pnpm or yarn lockfiles, because Workers Builds picks the package manager from them.

To set up the project in another Cloudflare account:

1. Log in: `npx wrangler login`.
2. Create the D1 database and paste the returned `database_id` into `wrangler.jsonc`:
   ```bash
   npx wrangler d1 create zoe-screenshot
   ```
3. Create the R2 bucket:
   ```bash
   npx wrangler r2 bucket create zoe-screenshots
   ```
4. Apply the database migrations: `npm run db:migrate:remote`.
5. Set the secrets:
   ```bash
   npx wrangler secret put CLIENT_ID_SECRET
   npx wrangler secret put APP_USERNAME   # optional
   npx wrangler secret put APP_PASSWORD   # optional
   ```
6. Deploy: `npm run deploy`. Add a custom domain in the Cloudflare dashboard if needed.

### Browser Run plan limits

| | Workers Free | Workers Paid |
| :--- | :--- | :--- |
| Browser time | 10 minutes per day | Usage-based (see [Browser Run pricing](https://developers.cloudflare.com/browser-run/pricing/)) |
| Concurrent browsers | 3 | 120 |
| New browsers | 1 every 20 seconds | 1 per second |

The Worker reuses idle browser sessions (kept alive for `BROWSER_KEEP_ALIVE_MS`) to stay within the new-browser rate. When Browser Run has no capacity, captures return `503 QUEUE_FULL`. On the Free plan, large full-page captures can also exceed the Worker CPU limit; the Paid plan is recommended for production use.

---

## Configuration

Non-secret variables live in `wrangler.jsonc` under `vars`; secrets are set with `wrangler secret put` (or `.dev.vars` locally).

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `CLIENT_ID_SECRET` | **required secret** | Signs anonymous browser identities; requests fail with `500 MISCONFIGURED` when missing |
| `APP_USERNAME` / `APP_PASSWORD` | empty | Optional HTTP Basic authentication; activates when both are set |
| `CORS_ORIGIN` | empty | Comma-separated allowed cross-origin callers; empty disables CORS. Preflight requests are answered before Basic authentication |
| `HISTORY_LIMIT` | `30` | Captures kept per anonymous owner; older images are deleted |
| `MAX_OUTPUT_PIXELS` | `50000000` | Maximum final rendered pixel count |
| `MAX_PAGE_HEIGHT` | `30000` | Maximum document height in CSS pixels |
| `MAX_SCREENSHOT_BYTES` | `20971520` | Maximum generated image size (fits Worker memory and the browser protocol message cap) |
| `NAVIGATION_TIMEOUT_MS` | `30000` | Remote navigation timeout |
| `BROWSER_KEEP_ALIVE_MS` | `60000` | Idle lifetime of reused Browser Run sessions (Browser Run allows up to 1200000, 20 minutes) |
| `ALLOW_PRIVATE_NETWORK` | `false` | Allows private network targets; intended only for trusted local development |

Captures are rate limited to 30 requests per minute per client IP (`CF-Connecting-IP`) with the `CAPTURE_RATE_LIMITER` binding; adjust `ratelimits` in `wrangler.jsonc`.

### Bindings

| Binding | Type | Purpose |
| :--- | :--- | :--- |
| `ASSETS` | Static assets (`public/`) | App shell; the Worker runs first so authentication and the owner cookie cover every page |
| `BROWSER` | Browser Run | Headless Chrome for captures |
| `SCREENSHOTS` | R2 bucket | Screenshot images (`screenshots/<filename>`) |
| `DB` | D1 database | Per-owner capture history (`migrations/`) |
| `CAPTURE_RATE_LIMITER` | Rate limiting | Per-IP capture limit |

### Security

The service blocks non-HTTP schemes, URLs with credentials, `localhost`, and private/reserved IP ranges. Target hostnames are resolved with DNS over HTTPS and refused if any address is private; resolution failures are refused. Requests made by the page itself are checked without DNS (scheme, blocked hostnames, literal private IPs). `/health` and `/ready` stay outside Basic authentication; `/ready` checks D1 and R2 and never starts a browser.

### PWA behavior

The interface can be installed from the in-app **Install app** button when the browser exposes the installation prompt. On iPhone and iPad, use **Share → Add to Home Screen**. The service worker caches only the local application shell; API requests and generated screenshots always remain network-only to preserve anonymous-history isolation and fresh capture results.

Capture history is isolated per anonymous browser using a signed, HTTP-only cookie. No account is required: visitors can only list or delete their own captures, while individual random screenshot URLs remain shareable. Set a stable `CLIENT_ID_SECRET` in production so ownership survives redeployments.


---

## Tech Stack

- **Runtime**: Cloudflare Workers (`nodejs_compat`)
- **Framework**: Hono
- **Headless engine**: Cloudflare Browser Run with `@cloudflare/puppeteer`
- **Storage**: R2 (images) and D1 (history)
- **Frontend**: Vanilla HTML5, Modern CSS Design System, ES Modules JavaScript, served as Workers static assets
- **Fonts & Icons**: Google Fonts (Outfit, Plus Jakarta Sans, JetBrains Mono), Phosphor Icons
