const KEY_PREFIX = 'screenshots/';
const FILENAME_PATTERN = /^screenshot-[a-f0-9]{24}\.(png|jpg|webp)$/;
const CONTENT_TYPES = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };

export function isScreenshotFilename(filename) {
  return FILENAME_PATTERN.test(filename);
}

export function contentTypeFor(filename) {
  return CONTENT_TYPES[filename.split('.').pop()] || 'application/octet-stream';
}

const objectKey = (filename) => `${KEY_PREFIX}${filename}`;

/**
 * Screenshot persistence: image bytes in R2, per-owner history metadata in D1.
 * History keeps at most `historyLimit` captures per owner; evicted images are deleted.
 */
export class CaptureLibrary {
  constructor({ db, bucket, historyLimit }) {
    this.db = db;
    this.bucket = bucket;
    this.historyLimit = historyLimit;
  }

  async save({ ownerId, ...item }, bytes) {
    await this.bucket.put(objectKey(item.filename), bytes, { httpMetadata: { contentType: contentTypeFor(item.filename) } });
    await this.db.prepare('INSERT INTO captures (id, owner_id, filename, created_at, data) VALUES (?, ?, ?, ?, ?)')
      .bind(item.id, ownerId, item.filename, Date.parse(item.timestamp) || Date.now(), JSON.stringify(item))
      .run();
    const { results } = await this.db.prepare('SELECT id, filename FROM captures WHERE owner_id = ? ORDER BY created_at DESC, rowid DESC LIMIT -1 OFFSET ?')
      .bind(ownerId, this.historyLimit)
      .all();
    if (results.length) await this.#remove(results);
  }

  async list(ownerId) {
    const { results } = await this.db.prepare('SELECT data FROM captures WHERE owner_id = ? ORDER BY created_at DESC, rowid DESC')
      .bind(ownerId)
      .all();
    return results.map((row) => JSON.parse(row.data));
  }

  async delete(id, ownerId) {
    const row = await this.db.prepare('SELECT id, filename FROM captures WHERE id = ? AND owner_id = ?').bind(id, ownerId).first();
    if (!row) return false;
    await this.#remove([row]);
    return true;
  }

  async clear(ownerId) {
    const { results } = await this.db.prepare('SELECT id, filename FROM captures WHERE owner_id = ?').bind(ownerId).all();
    if (!results.length) return { deleted: 0 };
    await this.db.prepare('DELETE FROM captures WHERE owner_id = ?').bind(ownerId).run();
    await this.#deleteImages(results);
    return { deleted: results.length };
  }

  async getImage(filename) {
    if (!isScreenshotFilename(filename)) return null;
    return this.bucket.get(objectKey(filename));
  }

  async ready() {
    await this.db.prepare('SELECT 1').first();
    await this.bucket.head(objectKey('readiness-probe'));
    return true;
  }

  async #remove(rows) {
    // D1 allows at most 100 bound parameters per statement.
    for (let start = 0; start < rows.length; start += 100) {
      const ids = rows.slice(start, start + 100).map((row) => row.id);
      await this.db.prepare(`DELETE FROM captures WHERE id IN (${ids.map(() => '?').join(', ')})`).bind(...ids).run();
    }
    await this.#deleteImages(rows);
  }

  async #deleteImages(rows) {
    await this.bucket.delete(rows.map((row) => objectKey(row.filename)));
  }
}

export function captureLibrary(env, config) {
  return new CaptureLibrary({ db: env.DB, bucket: env.SCREENSHOTS, historyLimit: config.historyLimit });
}
