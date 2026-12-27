import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { env, assertServerConfig } from './config/env.js';
import { createApp } from './app.js';

try {
  assertServerConfig();
} catch (e) {
  console.error(`\nConfiguration error: ${e.message}\n`);
  process.exit(1);
}

const { pool } = await import('./config/db.js');
// The built web app (frontend/dist) is served too when it exists, so http://localhost:5000 alone is a complete deployment.
const dist = env.frontendDist ? path.resolve(env.frontendDist) : fileURLToPath(new URL('../../frontend/dist', import.meta.url));
const app = createApp({ pool, staticDir: dist });
const provider = app.locals.ctx.provider;

const server = app.listen(env.port, () => {
  console.log(`API running on http://localhost:${env.port}  (${env.nodeEnv})`);
  console.log(`WhatsApp notifications: ${provider.simulated ? 'SIMULATION mode - no real messages are sent' : provider.name}`);
  console.log(`School timezone: ${env.schoolTimezone}`);
  if (app.locals.ctx.servesFrontend) console.log(`Web app: served from ${dist} (open http://localhost:${env.port})`);
});

// Slow or stalled clients must not be able to hold connections forever.
server.headersTimeout = 20_000;
server.requestTimeout = 30_000;
server.keepAliveTimeout = 5_000;

// Production safety: say it loudly when the documented demo accounts still have their published password.
if (env.nodeEnv === 'production') {
  try {
    const { default: bcrypt } = await import('bcryptjs');
    const { rows } = await pool.query(`SELECT username, password_hash FROM users WHERE is_demo = TRUE AND status = 'ACTIVE'`);
    const weak = [];
    for (const r of rows) if (await bcrypt.compare('School@123', r.password_hash)) weak.push(r.username);
    if (weak.length) console.warn(`\nSECURITY WARNING: ${weak.length} demo account(s) still use the published password School@123 (${weak.join(', ')}). Change the passwords or deactivate these accounts before real use.\n`);
  } catch (e) { console.warn('Could not check demo passwords:', e.message); }
}

process.on('unhandledRejection', (reason) => { console.error('Unhandled promise rejection:', reason); });
process.on('uncaughtException', (err) => { console.error('Uncaught exception, shutting down:', err); process.exit(1); });

async function shutdown(signal) {
  console.log(`${signal} received, shutting down...`);
  server.close(async () => { app.locals.ctx.loginLimiter.stop(); app.locals.ctx.apiLimiter.stop(); await pool.end(); process.exit(0); });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
