import { ApiError } from '../utils/errors.js';

/**
 * In-memory limiter for failed login attempts (no dependency). Two counters:
 *   - per IP + username  (stops guessing one account)
 *   - per IP             (stops spraying many usernames)
 * Successful logins clear the per-account counter. State is per process, which is fine for a single
 * server; use a shared store (e.g. Redis) if you ever run several API instances.
 */
export function createLoginLimiter({ windowMs, max, ipMax, now = () => Date.now() }) {
  const buckets = new Map();

  const sweep = () => { const t = now(); for (const [k, b] of buckets) if (b.resetAt <= t) buckets.delete(k); };
  const timer = setInterval(sweep, Math.min(windowMs, 60_000));
  timer.unref?.();

  const keys = (ip, username) => [`u:${ip}:${String(username || '').toLowerCase()}`, `i:${ip}`];
  const limits = [max, ipMax];
  const get = (k) => { const b = buckets.get(k); if (b && b.resetAt > now()) return b; buckets.delete(k); return null; };

  return {
    /** Throws a 429 ApiError when the caller is currently blocked. */
    check(ip, username) {
      keys(ip, username).forEach((k, i) => {
        const b = get(k);
        if (b && b.count >= limits[i]) {
          const retry = Math.max(1, Math.ceil((b.resetAt - now()) / 1000));
          throw new ApiError(429, 'TOO_MANY_ATTEMPTS', `Too many failed login attempts. Try again in ${Math.ceil(retry / 60)} minute(s).`, { retryAfterSeconds: retry }, { 'Retry-After': String(retry) });
        }
      });
    },
    recordFailure(ip, username) {
      for (const k of keys(ip, username)) {
        const b = get(k) || { count: 0, resetAt: now() + windowMs };
        b.count += 1;
        buckets.set(k, b);
      }
    },
    recordSuccess(ip, username) { buckets.delete(keys(ip, username)[0]); },
    stop() { clearInterval(timer); },
  };
}

/**
 * Generic per-client request limiter for the whole API (fixed window, in memory, no dependency). It is a safety net against a
 * runaway script or a flood, not a login defence (that is createLoginLimiter). max = 0 turns it off.
 */
export function createApiLimiter({ windowMs = 60_000, max = 1200, now = () => Date.now() } = {}) {
  const buckets = new Map();
  const timer = setInterval(() => { const t = now(); for (const [k, b] of buckets) if (b.resetAt <= t) buckets.delete(k); }, Math.min(windowMs, 60_000));
  timer.unref?.();
  const middleware = (req, res, next) => {
    if (!max) return next();
    const t = now();
    let b = buckets.get(req.ip);
    if (!b || b.resetAt <= t) { b = { count: 0, resetAt: t + windowMs }; buckets.set(req.ip, b); }
    b.count += 1;
    res.setHeader('RateLimit-Limit', String(max));
    res.setHeader('RateLimit-Remaining', String(Math.max(0, max - b.count)));
    if (b.count > max) {
      const retry = Math.max(1, Math.ceil((b.resetAt - t) / 1000));
      return next(new ApiError(429, 'RATE_LIMITED', 'Too many requests. Please slow down and try again shortly.', { retryAfterSeconds: retry }, { 'Retry-After': String(retry) }));
    }
    return next();
  };
  middleware.stop = () => clearInterval(timer);
  return middleware;
}
