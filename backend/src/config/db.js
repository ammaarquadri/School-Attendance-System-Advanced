import pg from 'pg';
import './pgTypes.js';
import { env, assertDatabaseConfig } from './env.js';

assertDatabaseConfig();
const { Pool } = pg;

// DB_SSL=true      -> TLS, certificate verified            DB_SSL=no-verify -> TLS, certificate not verified (some hosted databases)
// (unset)          -> whatever the URL says (?sslmode=require) / plain; hosted neon.tech databases use TLS with certificate verification.
const sslFromEnv = () => {
  const v = (process.env.DB_SSL || '').toLowerCase();
  if (v === 'true' || v === 'require') return true;
  if (v === 'no-verify') return { rejectUnauthorized: false };
  return env.databaseUrl.includes('neon.tech') ? true : undefined; // hosted neon.tech has a public certificate: verify it (use DB_SSL=no-verify only if your host cannot)
};

export const pool = new Pool({
  connectionString: env.databaseUrl,
  ssl: sslFromEnv(),
  max: Number(process.env.DB_POOL_MAX) || 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000, // fail with an error instead of hanging when the database is unreachable
  statement_timeout: 30_000,       // no single query may run for more than 30 s
});

// An idle connection can be dropped by the database (restart, network). Without this listener Node treats the event as an
// uncaught exception and the whole API crashes; with it the pool simply discards the connection and opens a new one.
pool.on('error', (err) => console.error('[db] idle connection error (connection discarded):', err.message));
