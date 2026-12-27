// Central, validated configuration. Nothing in here has a production secret baked in.
import dotenv from 'dotenv';
dotenv.config();

const WEAK_SECRETS = new Set([
  'replace_with_a_long_random_secret',
  'school_attendance_dev_secret_change_this_to_a_long_random_string_2026', // shipped in the original ZIP: treat as compromised
  'change_me', 'secret', 'jwt_secret',
]);

const list = (v) => (v || '').split(',').map((s) => s.trim()).filter(Boolean);

/** "http://localhost:5173" is the same app as "http://127.0.0.1:5173": allow both so either address works. */
export function withLoopbackTwins(origins) {
  const out = new Set(origins);
  for (const o of origins) {
    try {
      const u = new URL(o);
      if (u.hostname === 'localhost') { u.hostname = '127.0.0.1'; out.add(u.origin); }
      else if (u.hostname === '127.0.0.1') { u.hostname = 'localhost'; out.add(u.origin); }
    } catch { /* ignore malformed entries: they simply never match */ }
  }
  return [...out];
}
const int = (v, d) => (Number.isFinite(parseInt(v, 10)) ? parseInt(v, 10) : d);

export const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port: int(process.env.PORT, 5000),
  databaseUrl: process.env.DATABASE_URL,
  jwtSecret: process.env.JWT_SECRET,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '8h',
  clientOrigins: withLoopbackTwins(list(process.env.CLIENT_ORIGIN || 'http://localhost:5173')),
  // Behind a reverse proxy (or the Vite dev proxy) the real client address arrives in X-Forwarded-For. Only loopback is trusted by
  // default; set TRUST_PROXY to a number of hops, a subnet list, or "false" if you expose the API directly.
  trustProxy: process.env.TRUST_PROXY === undefined || process.env.TRUST_PROXY === '' ? 'loopback' : (process.env.TRUST_PROXY === 'false' ? false : (/^\d+$/.test(process.env.TRUST_PROXY) ? Number(process.env.TRUST_PROXY) : process.env.TRUST_PROXY)),
  // Folder with the built web app (frontend/dist). When it exists the API server also serves the app, so one address does everything.
  frontendDist: process.env.FRONTEND_DIST || '',
  schoolTimezone: process.env.SCHOOL_TIMEZONE || 'Asia/Kolkata',
  schoolName: process.env.SCHOOL_NAME || 'ABC School',
  bcryptRounds: int(process.env.BCRYPT_ROUNDS, 10),
  defaultCountryCode: process.env.DEFAULT_COUNTRY_CODE || '+91',
  // Safety net against floods from one address (requests per minute per IP, whole API). 0 = off.
  apiRateLimitPerMinute: int(process.env.API_RATE_LIMIT_PER_MINUTE, 1200),
  loginRateLimit: {
    windowMs: int(process.env.LOGIN_RATE_WINDOW_MINUTES, 15) * 60 * 1000,
    max: int(process.env.LOGIN_RATE_MAX_ATTEMPTS, 10),          // failed attempts per IP + username
    ipMax: int(process.env.LOGIN_RATE_MAX_PER_IP, 50),          // failed attempts per IP, any username
  },
  notifications: {
    // 'simulated' (default) never contacts WhatsApp. 'whatsapp_cloud' needs the credentials below.
    provider: (process.env.NOTIFICATION_PROVIDER || 'simulated').toLowerCase(),
    whatsappToken: process.env.WHATSAPP_ACCESS_TOKEN || '',
    whatsappPhoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID || '',
    whatsappApiVersion: process.env.WHATSAPP_API_VERSION || 'v20.0',
    whatsappTemplateName: process.env.WHATSAPP_TEMPLATE_NAME || '',
    whatsappTemplateLanguage: process.env.WHATSAPP_TEMPLATE_LANGUAGE || 'en',
    simulateFailureRate: Number(process.env.SIMULATED_FAILURE_RATE || 0),
  },
};

/** Throws a readable error when the minimum configuration is missing. */
export function assertDatabaseConfig() {
  if (!env.databaseUrl) {
    throw new Error('DATABASE_URL is not set. Copy backend/.env.example to backend/.env (or run setup.bat).');
  }
}

/** Extra checks required before the HTTP server may start. */
export function assertServerConfig() {
  assertDatabaseConfig();
  const s = env.jwtSecret;
  if (!s) throw new Error('JWT_SECRET is not set. Run setup.bat or: npm run env:init');
  if (WEAK_SECRETS.has(s) || s.length < 32) {
    throw new Error('JWT_SECRET is a known placeholder or shorter than 32 characters. Run: npm run env:init (it generates a strong one).');
  }
  if (!['simulated', 'whatsapp_cloud'].includes(env.notifications.provider)) {
    throw new Error(`NOTIFICATION_PROVIDER must be "simulated" or "whatsapp_cloud" (got "${env.notifications.provider}").`);
  }
  if (env.notifications.provider === 'whatsapp_cloud' && (!env.notifications.whatsappToken || !env.notifications.whatsappPhoneNumberId)) {
    throw new Error('NOTIFICATION_PROVIDER=whatsapp_cloud requires WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID.');
  }
  const problems = configProblems(env);
  if (problems.length) throw new Error(`Invalid configuration:\n  - ${problems.join('\n  - ')}`);
}

/** Pure validation of the tunable settings (exported for tests). Returns a list of readable problems. */
export function configProblems(cfg) {
  const out = [];
  const prod = cfg.nodeEnv === 'production';
  if (!Number.isInteger(cfg.port) || cfg.port < 1 || cfg.port > 65535) out.push('PORT must be a number between 1 and 65535.');
  if (!Number.isInteger(cfg.bcryptRounds) || cfg.bcryptRounds < (prod ? 10 : 4) || cfg.bcryptRounds > 15) out.push(`BCRYPT_ROUNDS must be between ${prod ? 10 : 4} and 15 (higher is slower and safer).`);
  if (!/^\d+\s*[smhd]?$/.test(String(cfg.jwtExpiresIn))) out.push('JWT_EXPIRES_IN must look like 30m, 8h or 1d.');
  else if (/^\d+\s*d$/.test(String(cfg.jwtExpiresIn)) && parseInt(cfg.jwtExpiresIn, 10) > 7) out.push('JWT_EXPIRES_IN longer than 7d is not allowed: sessions should be short.');
  const rate = cfg.notifications.simulateFailureRate;
  if (!Number.isFinite(rate) || rate < 0 || rate > 1) out.push('SIMULATED_FAILURE_RATE must be a number between 0 and 1.');
  if (!Number.isInteger(cfg.apiRateLimitPerMinute) || cfg.apiRateLimitPerMinute < 0) out.push('API_RATE_LIMIT_PER_MINUTE must be 0 (off) or a positive number.');
  if (cfg.loginRateLimit.max < 1 || cfg.loginRateLimit.ipMax < 1 || cfg.loginRateLimit.windowMs < 1) out.push('The LOGIN_RATE_* settings must be positive numbers.');
  try { Intl.DateTimeFormat('en', { timeZone: cfg.schoolTimezone }); } catch { out.push(`SCHOOL_TIMEZONE "${cfg.schoolTimezone}" is not a valid IANA time zone (e.g. Asia/Kolkata).`); }
  if (!/^\+\d{1,4}$/.test(cfg.defaultCountryCode)) out.push('DEFAULT_COUNTRY_CODE must look like +91.');
  if (!cfg.schoolName || cfg.schoolName.length > 100) out.push('SCHOOL_NAME must be 1-100 characters.');
  return out;
}

export const isWeakSecret = (s) => !s || s.length < 32 || WEAK_SECRETS.has(s);
