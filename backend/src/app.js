import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { env } from './config/env.js';
import { createProvider } from './services/notifications/providers/index.js';
import { createLoginLimiter, createApiLimiter } from './middleware/rateLimiter.js';
import { requestId, notFoundHandler, errorHandler } from './middleware/errorHandler.js';
import { ApiError } from './utils/errors.js';
import authRoutes from './routes/auth.js';
import teacherRoutes from './routes/teacher.js';
import adminRoutes from './routes/admin.js';
import commonRoutes from './routes/common.js';
import { schoolToday } from './services/attendanceService.js';

/**
 * Builds the Express app. Everything environment-specific is injectable so tests can use a throw-away
 * database, a fixed clock and a fake WhatsApp provider:
 *   createApp({ pool, config, clock, provider, log })
 */
export function createApp({ pool, config = env, clock = { now: () => new Date() }, provider, log = console, staticDir = null } = {}) {
  if (!pool) throw new Error('createApp requires a pg Pool');
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy ?? false);

  const ctx = {
    pool, config, clock, log,
    provider: provider || createProvider(config),
    loginLimiter: createLoginLimiter({ windowMs: config.loginRateLimit.windowMs, max: config.loginRateLimit.max, ipMax: config.loginRateLimit.ipMax }),
  };
  ctx.apiLimiter = createApiLimiter({ windowMs: 60_000, max: config.apiRateLimitPerMinute ?? 0 });
  app.locals.ctx = ctx;

  app.use(requestId);
  // helmet's default CSP adds "upgrade-insecure-requests", which makes browsers request the scripts and the API over https://.
  // A school network normally serves this app over plain http (http://192.168.x.x:5000), where that would break the whole app.
  // Terminate TLS in a reverse proxy and let it add the header if you deploy with https.
  app.use(helmet({ contentSecurityPolicy: { useDefaults: true, directives: { 'upgrade-insecure-requests': null } } }));
  // Browsers must come from an allowed origin OR from the very address that serves this API (same-origin: the web app served by
  // this server, or the Vite dev proxy opened from another device). Requests without an Origin header (curl, server-to-server) pass.
  app.use(cors((req, cb) => {
    const origin = req.headers.origin;
    const trusted = req.app.get('trust proxy fn');
    const hosts = [req.headers.host];
    if (trusted && trusted(req.socket.remoteAddress, 0) && req.headers['x-forwarded-host']) hosts.push(String(req.headers['x-forwarded-host']).split(',')[0].trim());
    let sameOrigin = false;
    try { sameOrigin = !!origin && hosts.includes(new URL(origin).host); } catch { /* malformed Origin: not same-origin */ }
    if (!origin || sameOrigin || config.clientOrigins.includes(origin)) return cb(null, { origin: true });
    return cb(new ApiError(403, 'CORS_BLOCKED', 'Origin not allowed'));
  }));
  app.use(express.json({ limit: '100kb' }));
  app.use('/api', (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  app.use('/api', ctx.apiLimiter);

  app.get('/api/health', async (req, res) => {
    try {
      await pool.query('SELECT 1');
      const now = ctx.clock.now();
      res.json({
        status: 'ok', database: 'connected', notifications: ctx.provider.simulated ? 'simulated' : ctx.provider.name,
        // the server is the authority for "today": the web app syncs to this instead of trusting the PC clock
        serverTime: now.toISOString(), timezone: config.schoolTimezone, schoolDate: schoolToday(ctx),
      });
    } catch {
      res.status(503).json({ status: 'error', database: 'disconnected' });
    }
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/teacher', teacherRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api', commonRoutes);

  // Optional: serve the built web app from the same address (production / single-origin deployment).
  if (staticDir && fs.existsSync(path.join(staticDir, 'index.html'))) {
    const indexHtml = path.join(staticDir, 'index.html');
    app.use(express.static(staticDir, {
      index: false,
      setHeaders(res, file) { // hashed build assets can be cached for a year; everything else must be revalidated
        res.setHeader('Cache-Control', /[\\/]assets[\\/]/.test(file) ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
    }));
    // any other GET that is not the API is a client-side route (React Router)
    app.get(/^(?!\/api(\/|$)).*/, (req, res) => { res.set('Cache-Control', 'no-cache'); res.sendFile(indexHtml); });
    ctx.servesFrontend = true;
  }

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
