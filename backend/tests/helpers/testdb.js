// Creates a throw-away database per test file so tests never touch your real data.
// Needs a PostgreSQL user that may CREATE DATABASE (the Docker "school_user" can).
import crypto from 'node:crypto';
import pg from 'pg';
import '../../src/config/pgTypes.js';
import { env } from '../../src/config/env.js';

function urlFor(base, dbName) { const u = new URL(base); u.pathname = `/${dbName}`; return u.toString(); }

export async function createTestDb(prefix = 'sat_test') {
  if (!env.databaseUrl) throw new Error('DATABASE_URL must be set to run database tests.');
  const name = `${prefix}_${crypto.randomBytes(4).toString('hex')}`;
  const admin = new pg.Client({ connectionString: urlFor(env.databaseUrl, 'postgres') });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();
  const url = urlFor(env.databaseUrl, name);
  return {
    name, url,
    client: async () => { const c = new pg.Client({ connectionString: url }); await c.connect(); return c; },
    drop: async () => {
      const a = new pg.Client({ connectionString: urlFor(env.databaseUrl, 'postgres') });
      await a.connect();
      await a.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      await a.end();
    },
  };
}
