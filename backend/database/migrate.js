// Versioned SQL migration runner.
//   node database/migrate.js            apply all pending migrations (default, safe to re-run)
//   node database/migrate.js status     list applied / pending migrations
//   node database/migrate.js reset --confirm=<database name>   DROP ALL DATA and re-migrate (development only)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import '../src/config/pgTypes.js';
import { env, assertDatabaseConfig } from '../src/config/env.js';

const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');
const LOCK_KEY = 727_001; // arbitrary application-wide advisory lock id

export function listMigrationFiles(dir = MIGRATIONS_DIR) {
  return fs.readdirSync(dir).filter((f) => /^\d{3}_.+\.sql$/.test(f)).sort().map((file) => {
    const sql = fs.readFileSync(path.join(dir, file), 'utf8');
    return { version: file.slice(0, 3), name: file.slice(4, -4), file, sql, checksum: crypto.createHash('sha256').update(sql.replace(/\r\n/g, '\n')).digest('hex') };
  });
}

async function ensureTable(client) {
  await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version TEXT PRIMARY KEY, name TEXT NOT NULL, checksum TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
}

/** Applies pending migrations. Each file runs in its own transaction; failure rolls that file back. */
export async function migrate({ connectionString = env.databaseUrl, dir = MIGRATIONS_DIR, log = console.log } = {}) {
  const client = new pg.Client({ connectionString });
  await client.connect();
  const applied = [];
  try {
    await client.query('SELECT pg_advisory_lock($1)', [LOCK_KEY]); // two runners can never race
    await ensureTable(client);
    const done = new Map((await client.query('SELECT version, checksum FROM schema_migrations')).rows.map((r) => [r.version, r.checksum]));
    for (const m of listMigrationFiles(dir)) {
      if (done.has(m.version)) {
        if (done.get(m.version) !== m.checksum) {
          throw new Error(`Migration ${m.file} was modified after it was applied. Never edit applied migrations; add a new one.`);
        }
        continue;
      }
      log(`Applying ${m.file} ...`);
      try {
        await client.query('BEGIN');
        await client.query(m.sql);
        await client.query('INSERT INTO schema_migrations(version,name,checksum) VALUES($1,$2,$3)', [m.version, m.name, m.checksum]);
        await client.query('COMMIT');
        applied.push(m.file);
      } catch (e) {
        await client.query('ROLLBACK');
        e.message = `Migration ${m.file} failed and was rolled back: ${e.message}`;
        throw e;
      }
    }
    log(applied.length ? `Applied ${applied.length} migration(s).` : 'Database is up to date.');
    return applied;
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY]).catch(() => {});
    await client.end();
  }
}

export async function status({ connectionString = env.databaseUrl, dir = MIGRATIONS_DIR } = {}) {
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    await ensureTable(client);
    const rows = (await client.query('SELECT version, applied_at FROM schema_migrations')).rows;
    const map = new Map(rows.map((r) => [r.version, r.applied_at]));
    return listMigrationFiles(dir).map((m) => ({ file: m.file, applied: map.has(m.version), applied_at: map.get(m.version) || null }));
  } finally { await client.end(); }
}

async function reset({ connectionString = env.databaseUrl, confirm }) {
  const dbName = new URL(connectionString).pathname.slice(1);
  if (env.nodeEnv === 'production') throw new Error('Refusing to reset a production database.');
  if (confirm !== dbName) {
    throw new Error(`This DELETES ALL DATA in database "${dbName}". To proceed run:\n  npm run db:reset -- --confirm=${dbName}`);
  }
  const client = new pg.Client({ connectionString });
  await client.connect();
  try { await client.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;'); } finally { await client.end(); }
  console.log(`All data in "${dbName}" deleted.`);
  await migrate({ connectionString });
}

// ---- CLI ----
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const [cmd = 'up', ...rest] = process.argv.slice(2);
  try {
    assertDatabaseConfig();
    if (cmd === 'up' || cmd === 'migrate') await migrate();
    else if (cmd === 'status') for (const s of await status()) console.log(`${s.applied ? '[applied]' : '[pending]'} ${s.file}`);
    else if (cmd === 'reset') await reset({ confirm: (rest.find((a) => a.startsWith('--confirm=')) || '').slice(10) });
    else { console.error(`Unknown command "${cmd}". Use: up | status | reset`); process.exitCode = 2; }
  } catch (e) {
    console.error(`\n${e.message}`);
    process.exitCode = 1;
  }
}
