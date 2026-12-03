'use strict';
// Persistence: Postgres when DATABASE_URL is set (Render), otherwise JSON files on disk.
const fs = require('fs/promises');
const path = require('path');

const EXPIRE_DAYS = 120;

function postgresStore(url) {
  const { Pool } = require('pg');
  let host = '';
  try { host = new URL(url).hostname; } catch { /* ignore */ }
  // Render's internal hostnames have no dots and need no TLS; external ones do.
  const ssl = process.env.PGSSLMODE === 'disable' ? false
    : (process.env.PGSSLMODE === 'require' || host.includes('.')) && host !== 'localhost' ? { rejectUnauthorized: false } : false;
  const pool = new Pool({ connectionString: url, ssl, max: 5 });
  pool.on('error', e => console.error('[db] idle client error', e.message));
  return {
    kind: 'postgres',
    async init() {
      await pool.query(`CREATE TABLE IF NOT EXISTS rooms (
        code TEXT PRIMARY KEY,
        data JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
      const r = await pool.query(`DELETE FROM rooms WHERE updated_at < now() - ($1 || ' days')::interval`, [String(EXPIRE_DAYS)]);
      if (r.rowCount) console.log(`[db] expired ${r.rowCount} old rooms`);
    },
    async load(code) {
      const r = await pool.query('SELECT data FROM rooms WHERE code = $1', [code]);
      return r.rows[0] ? r.rows[0].data : null;
    },
    async save(room) {
      await pool.query(
        `INSERT INTO rooms (code, data, updated_at) VALUES ($1, $2, now())
         ON CONFLICT (code) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
        [room.code, JSON.stringify(room)]);
    },
    async ping() { await pool.query('SELECT 1'); },
    async close() { await pool.end(); },
  };
}

function fileStore(dir) {
  const file = code => path.join(dir, `${code.replace(/[^A-Z0-9]/g, '')}.json`);
  return {
    kind: 'file',
    async init() {
      await fs.mkdir(dir, { recursive: true });
      const cutoff = Date.now() - EXPIRE_DAYS * 864e5;
      for (const f of await fs.readdir(dir)) {
        const p = path.join(dir, f);
        const st = await fs.stat(p).catch(() => null);
        if (st && st.mtimeMs < cutoff) await fs.unlink(p).catch(() => {});
      }
    },
    async load(code) {
      try { return JSON.parse(await fs.readFile(file(code), 'utf8')); } catch { return null; }
    },
    async save(room) {
      const p = file(room.code);
      const tmp = `${p}.${process.pid}.tmp`;
      await fs.writeFile(tmp, JSON.stringify(room));
      await fs.rename(tmp, p);
    },
    async ping() {},
    async close() {},
  };
}

function createStore() {
  if (process.env.DATABASE_URL) return postgresStore(process.env.DATABASE_URL);
  return fileStore(process.env.DATA_DIR || path.join(__dirname, '..', 'data'));
}

module.exports = { createStore };
