// Integration behaviour of the HTTP server as a whole: health/time sync, CORS twins, proxy awareness,
// serving the built web app from the same address, and clean JSON for unknown API routes.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startHarness, TODAY, NOW } from './helpers/apiHarness.js';
import { withLoopbackTwins, env } from '../src/config/env.js';
import { createApp } from '../src/app.js';

describe('server integration', () => {
  let h;
  before(async () => { h = await startHarness(); });
  after(async () => { await h.close(); });

  test('health exposes the server clock, school date and timezone so the web app does not trust the PC clock', async () => {
    const r = await h.api('GET', '/api/health');
    assert.equal(r.status, 200);
    assert.deepEqual([r.body.status, r.body.database, r.body.notifications], ['ok', 'connected', 'simulated']);
    assert.deepEqual([r.body.serverTime, r.body.schoolDate, r.body.timezone], [new Date(NOW).toISOString(), TODAY, 'Asia/Kolkata']);
    h.setNow('2026-11-21T19:00:00Z'); // 00:30 on 22 Nov in India
    assert.equal((await h.api('GET', '/api/health')).body.schoolDate, '2026-11-22');
    h.resetClock();
    assert.equal(JSON.stringify(r.body).includes('password'), false);
  });

  test('CORS: localhost and 127.0.0.1 twins are both accepted, strangers are not', async () => {
    assert.deepEqual(withLoopbackTwins(['http://localhost:5173']).sort(), ['http://127.0.0.1:5173', 'http://localhost:5173']);
    assert.deepEqual(withLoopbackTwins(['https://school.example']), ['https://school.example']);
    assert.ok(env.clientOrigins.includes('http://127.0.0.1:5173'), 'default config includes the 127.0.0.1 twin');
    const url = await h.newApp({ clientOrigins: withLoopbackTwins(['http://localhost:5173']) });
    for (const origin of ['http://localhost:5173', 'http://127.0.0.1:5173']) {
      const r = await h.api('GET', '/api/health', { url, headers: { Origin: origin } });
      assert.equal(r.headers.get('access-control-allow-origin'), origin);
    }
    assert.equal((await h.api('GET', '/api/health', { url, headers: { Origin: 'http://192.168.1.5:5173' } })).status, 403);
    const pre = await h.api('OPTIONS', '/api/teacher/dashboard', { url, headers: { Origin: 'http://127.0.0.1:5173', 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'authorization' } });
    assert.ok(pre.status < 300);
    assert.match(pre.headers.get('access-control-allow-headers') || '', /authorization/i);
  });

  test('CORS: the address that serves the API is always allowed (LAN / proxy), a foreign origin claiming nothing is not', async () => {
    const url = await h.newApp({ clientOrigins: [] });
    const host = new URL(url).host;
    const same = await h.api('POST', '/api/auth/login', { url, body: { username: 'x', password: 'y' }, headers: { Origin: `http://${host}` } });
    assert.notEqual(same.body?.code, 'CORS_BLOCKED');
    const proxied = await h.api('GET', '/api/health', { url, headers: { Origin: 'http://192.168.1.20:5173', 'X-Forwarded-Host': '192.168.1.20:5173' } });
    assert.equal(proxied.status, 200, 'X-Forwarded-Host is honoured from a trusted (loopback) proxy');
    const spoof = await h.newApp({ clientOrigins: [], trustProxy: false });
    assert.equal((await h.api('GET', '/api/health', { url: spoof, headers: { Origin: 'http://192.168.1.20:5173', 'X-Forwarded-Host': '192.168.1.20:5173' } })).status, 403);
    assert.equal((await h.api('GET', '/api/health', { url, headers: { Origin: 'http://evil.example' } })).status, 403);
  });

  test('behind a loopback proxy the login limiter sees each client (X-Forwarded-For), not the proxy', async () => {
    const url = await h.newApp({ loginRateLimit: { windowMs: 60_000, max: 1000, ipMax: 3 } });
    const bad = (ip) => h.api('POST', '/api/auth/login', { url, body: { username: `nobody${Math.random()}`, password: 'wrong-pass1' }, headers: { 'X-Forwarded-For': ip } });
    for (let i = 0; i < 3; i++) assert.equal((await bad('203.0.113.7')).status, 401);
    assert.equal((await bad('203.0.113.7')).status, 429, 'the abusive client is blocked');
    assert.equal((await bad('203.0.113.8')).status, 401, 'another client behind the same proxy is not');
  });

  test('without trust proxy a spoofed X-Forwarded-For is ignored', async () => {
    const url = await h.newApp({ trustProxy: false, loginRateLimit: { windowMs: 60_000, max: 1000, ipMax: 3 } });
    const bad = (ip) => h.api('POST', '/api/auth/login', { url, body: { username: `nobody${Math.random()}`, password: 'wrong-pass1' }, headers: { 'X-Forwarded-For': ip } });
    for (let i = 0; i < 3; i++) await bad(`198.51.100.${i}`);
    assert.equal((await bad('198.51.100.99')).status, 429, 'rotating the header does not evade the limit');
  });

  test('serves the built web app: SPA fallback, caching rules, and JSON (never HTML) for unknown /api paths', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dist-'));
    fs.mkdirSync(path.join(dir, 'assets'));
    fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>Attendly</title><div id="root"></div>');
    fs.writeFileSync(path.join(dir, 'assets', 'app-abc123.js'), 'console.log(1)');
    fs.writeFileSync(path.join(dir, 'favicon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
    try {
      const url = await h.newApp({}, { staticDir: dir });
      const home = await h.api('GET', '/', { url });
      assert.equal(home.status, 200);
      assert.match(home.text, /Attendly/);
      assert.match(home.headers.get('cache-control'), /no-cache/);
      const deep = await h.api('GET', '/admin/classes/12', { url });
      assert.match(deep.text, /id="root"/, 'client-side routes return the app shell');
      const asset = await h.api('GET', '/assets/app-abc123.js', { url });
      assert.match(asset.headers.get('cache-control'), /immutable/);
      assert.match(asset.headers.get('content-type'), /javascript/);
      assert.match((await h.api('GET', '/favicon.svg', { url })).headers.get('cache-control'), /no-cache/);
      const api404 = await h.api('GET', '/api/does-not-exist', { url });
      assert.deepEqual([api404.status, api404.body.code], [404, 'ROUTE_NOT_FOUND']);
      assert.equal((await h.api('GET', '/api', { url })).status, 404);
      assert.equal((await h.api('GET', '/api/health', { url })).body.status, 'ok');
      assert.equal(home.headers.get('x-powered-by'), null);
      const csp = home.headers.get('content-security-policy');
      assert.ok(csp, 'helmet CSP stays on for the app shell');
      assert.match(csp, /script-src 'self'/);
      assert.doesNotMatch(csp, /upgrade-insecure-requests/, 'would break plain-http LAN deployments');
      // no path traversal out of the web folder
      const evil = await h.api('GET', '/..%2f..%2fetc%2fpasswd', { url });
      assert.doesNotMatch(evil.text, /root:/);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  test('without a built web app the server is API-only: / is a clean JSON 404', async () => {
    const r = await h.api('GET', '/');
    assert.deepEqual([r.status, r.body.code], [404, 'ROUTE_NOT_FOUND']);
  });
});
