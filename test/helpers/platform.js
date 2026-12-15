import fs from 'node:fs/promises';
import { getPlatformProxy } from 'wrangler';
import { baseEnv } from './env.js';

const MIGRATION = new URL('../../migrations/0001_create_captures.sql', import.meta.url);

/**
 * Starts in-memory local D1/R2/rate-limit bindings from wrangler.jsonc and applies migrations.
 * Variables from local `.env`/`.dev.vars` files are overridden so tests stay deterministic.
 */
export async function startPlatform(overrides = {}) {
  const proxy = await getPlatformProxy({ persist: false });
  const sql = (await fs.readFile(MIGRATION, 'utf8')).replace(/--.*$/gm, '');
  const statements = sql.split(';').map((statement) => statement.trim()).filter(Boolean);
  await proxy.env.DB.batch(statements.map((statement) => proxy.env.DB.prepare(statement)));
  const env = {
    ...proxy.env,
    ...baseEnv({ APP_USERNAME: '', APP_PASSWORD: '', CORS_ORIGIN: '', ALLOW_PRIVATE_NETWORK: 'false', HISTORY_LIMIT: '30' }),
    ...overrides
  };
  return { env, dispose: () => proxy.dispose() };
}

export async function resetTables(env) {
  await env.DB.prepare('DELETE FROM captures').run();
  const listed = await env.SCREENSHOTS.list();
  if (listed.objects.length) await env.SCREENSHOTS.delete(listed.objects.map((object) => object.key));
}
