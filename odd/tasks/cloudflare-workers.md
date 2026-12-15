# Cloudflare Workers rewrite

Objective: run Zoe Screenshot as a Cloudflare Worker (Hono + Browser Run + R2 + D1 + static assets), replacing the Express/Docker runtime.
Branch: `feat/cloudflare-workers` · Delivery strategy: `ask-on-risk` · Test runner: `node --test` (+ `wrangler dev` end-to-end with local Chrome).

## Specs

- **S1** — The app deploys to Cloudflare as a Worker. User: "Quiero desplegar este proyecto en Cloudflare" / "Reescribamos para Workers". Acceptance: `wrangler.jsonc` declares every binding; `wrangler dev` serves the full app locally; `wrangler deploy --dry-run` bundles without errors. No remote resource creation or deploy without explicit user approval.
- **S2** — Preserve the public HTTP contract used by `public/js/app.js`, `public/sw.js` and the README API reference: `POST /api/screenshot` (same JSON request and `data` fields), `GET /api/screenshot/direct` (binary image), `GET /api/history`, `DELETE /api/history`, `DELETE /api/history/:id`, `GET /api/download/:filename`, `GET /storage/screenshots/:filename`, `GET /health`, `GET /ready`, SPA fallback to `index.html`. Error bodies keep `{ success: false, code, error }` and the error codes in `src/errors.js`.
- **S3** — Captures run on Browser Run via `@cloudflare/puppeteer`, keeping the existing capture behavior (viewport/scale/format/quality/fullPage, banner removal, animation preparation, color scheme, mobile emulation, WebP→JPEG fallback). Browser sessions are reused (`sessions()` + `connect()`, `keep_alive`) because the Workers Free plan allows one new browser every 20 s.
- **S4** — Images persist in R2; per-owner history persists in D1 with read-after-write consistency and eviction beyond `HISTORY_LIMIT` per owner (same as the file repository). The direct endpoint does not persist.
- **S5** — Security parity: optional HTTP Basic auth (secrets `APP_USERNAME`/`APP_PASSWORD`) covering the app shell and API but not `/health` and `/ready`; signed anonymous owner cookie (`CLIENT_ID_SECRET`, required); per-owner isolation of history/delete; SSRF guard that fails closed (HTTP/HTTPS only, no credentials, blocked hostnames, private/reserved IPs including DNS resolution of the target); CORS via `CORS_ORIGIN`; `X-Content-Type-Options` and `Referrer-Policy` headers.
- **S6** — Abuse limits: per-client capture rate limit keyed on `CF-Connecting-IP` using the Workers Rate Limiting binding (30 per 60 s); `/ready` never launches a browser; size limits lowered to fit Workers memory and the 32 MiB CDP message cap.
- **S7** — Dependencies stay current and the README documents Workers setup, bindings, secrets, local development and deployment.

Assumptions (not stated by the user, chosen by the agent; confirm or correct):
- A1: The Express server, Dockerfile, docker-compose and Dokploy docs are removed (recoverable from git history); Workers becomes the only runtime.
- A2: Subresource requests inside the page are checked syntactically (scheme, blocked hostnames, literal private IPs); only the navigation target is DNS-resolved (DoH), to stay within Workers subrequest limits.
- A3: `RateLimit-*` response headers are dropped (the binding does not expose remaining counts); `QUEUE_FULL` now means Browser Run returned a concurrency/limit error.
- A4: Default limits become `MAX_SCREENSHOT_BYTES=20 MiB`, `MAX_OUTPUT_PIXELS=50,000,000`.

## Tasks

| ID | Specs | Route | Status | Commit |
|----|-------|-------|--------|--------|
| T1 | S1, S2, S5 | inline | done (11 tests GREEN, dry-run bundle OK) | 87a05aa |
| T2 | S5 | inline | done (12 tests GREEN; differential vs base) | 0cd89bd |
| T3 | S2, S4 | inline | done (7 tests GREEN on local D1/R2) | 5d679a7 |
| T4 | S2, S3, S6 | inline | done (18 tests GREEN; 48 total) | 577f9b6 |
| T5 | S1, S7, A1 | inline | done (48 tests GREEN, audit 0, dry-run OK, wrangler dev e2e OK) | 82a98f7 |
| T6 | S1–S7 | delegated (independent verifier: high-risk items 2, 3, 5) | done (S1–S4, S6–S7 PASS; S5 PARTIAL → fixed; 54 tests GREEN) | 62e33a2 |

- T1: Worker skeleton — `wrangler.jsonc`, Hono app, security headers, `/health`, optional Basic auth, anonymous owner cookie (Web Crypto HMAC), assets with Worker-first routing and SPA fallback.
- T2: URL policy port — DoH resolver with injected fetch, fail closed, syntactic subresource check.
- T3: Storage — R2 image store, D1 history repository + migration, history/delete/clear/download/storage routes, `/ready`.
- T4: Capture — Browser Run session pool, capture service port, POST and direct endpoints, rate limit binding, error mapping.
- T5: Remove Node/Express/Docker runtime, update package scripts, README, env docs; end-to-end run under `wrangler dev`.
- T6: Independent verification of the whole feature.

Route evidence: one sequential behavior chain (each task builds on the previous), no parallel units → no Writer trigger; parent writes inline.

## Log

- L1 (2026-12-15, user): "Quiero desplegar este proyecto en Cloudflare, que necesitamos cambiar o agregar? y revisemos las dependencias y actualicemos"
- L2 (2026-12-15, user): "Reescribamos para Workers"
- L3: Base commit `563a0f9` (dependency update, node_modules untracked). Express 5/Puppeteer 26 work becomes moot after T5.
- L4: Evidence — Browser Run Free plan: 10 browser-minutes/day, 3 concurrent, 1 new browser per 20 s, 60 s timeout; local `wrangler dev` runs a local Chrome; local dev does not support requests > 1 MB. `@cloudflare/puppeteer@2.0.1`: `setUserAgent(string)`, `browser.connected`, `sessions/connect/launch(endpoint, { keep_alive })`. Hono 5 core API unchanged for this use.
- L5: T2 differential check vs `563a0f9` url-policy: only difference `::ffff:172.16.0.1` now private (old code missed IPv4-mapped 172.16/12) — intended hardening. Workerd DoH reachability still to verify in T5.
- L6: T3 note — save writes R2 before D1; a D1 failure can orphan an R2 object (no history row points to it). Accepted; candidate follow-up: R2 lifecycle rule or cleanup job.
- L7: T4 parity fixes found by reading the Express routes: form-urlencoded POST bodies and the 64 KB body limit restored (tests added). Invalid JSON now yields 400 'Website URL is required' instead of a body-parser 400. `test/test-text-blur.js` was already broken on base (file:// is blocked by the URL policy); manual scripts replaced by an HTTP smoke script in T5. `EXPOSE_TEST_STATIC` (/test-static) is not ported.
- L8: T5 e2e under `wrangler dev` (workerd + local Chrome): /health, /ready, SPA deep path, POST capture (DoH resolved example.com), R2 view, download attachment, history, direct PNG, delete → 404, private targets refused (localhost, 127.0.0.1.nip.io via real DoH), heavy 2880x7530 PNG 1.03 MB in 4.2 s. `pnpm install --lockfile-only` auto-added `minimumReleaseAgeExclude: hono@5.0.3` to pnpm-workspace.yaml (hono 5.0.3 published 2026-12-14); reverted, surfaced to user.
- L9: T6 verifier (sonnet) verdicts: S1–S4, S6, S7 PASS; S5 PARTIAL. Confirmed findings fixed in one correction batch with regression tests: CORS preflight blocked by Basic auth (order regression), trailing-dot blocked hostnames, IPv6 6to4/SIIT/local NAT64 forms, per-row D1 deletes (Free plan query budget), discard session when context close fails. Accepted, not fixed: `'unknown'` rate-limit key fallback when CF-Connecting-IP is absent (always present on Cloudflare); eviction ordered by capture timestamp. Contract differences accepted (frontend does not use them): /health no `queue`, /ready `browser` boolean, image Cache-Control (`private, max-age=3600` view, `no-store` download), 404 body for missing image `{code:'NOT_FOUND'}`, unknown non-GET routes 405 from assets. Pre-existing: README said quality 1–100, code clamps 10–100.
- L10: Native review (RDD on): assess `--base-ref 563a0f9 --committed-only` → risk high (hot_path auth + escalation item 2), review_due. START stopped terminally with `lens_context_budget_exceeded` (7,919 changed lines incl. lockfiles); no authority created. Next: per-commit review of 87a05aa (auth/cookie), 0cd89bd (SSRF) and 62e33a2 (fixes), which requires checking out each commit — pending user decision.
- L11: Open user decisions: (1) create D1/R2 resources, secrets and deploy (remote, not authorized yet); (2) keep or delete `pnpm-lock.yaml`/`pnpm-workspace.yaml` (workspace still lists vestigial `allowBuilds: puppeteer`) and `.env.example` (unreadable to the agent, now stale); (3) hono 5.0.3 published 2026-12-14; (4) native per-commit review.
- L12 (2026-12-15, user): "El despliegue lo empece antes de estos cambios y falló, revisa, toca actualziar el repo y reintentarlo"
- L13: Failed Workers Builds run 11d7f43c (Git integration macdu07/zoe-screenshot-tool, branch main, deploy `npx wrangler deploy`): `pnpm install --frozen-lockfile` → "ERR packages field missing or empty" (pnpm-workspace.yaml without packages). Fix 64edc6b: removed pnpm files, Worker renamed to `zoe-screenshot-tool`, D1 id set. Provisioned via API: D1 `zoe-screenshot` (b20ecd40-209e-4967-89b0-5236982d7918) with migration 0001 applied, R2 `zoe-screenshots`, secret CLIENT_ID_SECRET (random, generated server-side, never printed). main fast-forwarded and pushed; build bb1823a5 success → https://zoe-screenshot-tool.maocorrea-d.workers.dev.
- L14: Production smoke found QUEUE_FULL on the capture right after a fresh launch: released session still listed as connected, relaunch hit 429 (1 new browser / 20 s). Fix 3edbd3a (retry reuse on capacity errors, log causes) confirmed by logs (retries on attempts 1–2); budget widened in ba370f1 (4 attempts × 2 s). Cold-start production smoke passed on ba370f1 (health, ready, shell, png/jpg/webp capture+view+delete, direct, SSRF refusal).
- L15 (2026-12-15, user): "Se dej apublica" — decision: keep the deployed app public (no APP_USERNAME/APP_PASSWORD). Abuse limits remain the per-IP rate limit (30/min) and the Browser Run plan quota.
