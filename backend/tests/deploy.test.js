// STATIC checks of the Phase 5 deployment files (start-production.bat, Dockerfile). Nothing here executes them.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

describe('start-production.bat (static)', () => {
  const text = read('start-production.bat');
  const code = text.split(/\r?\n/).filter((l) => !/^\s*rem\b/i.test(l)).join('\n');
  test('CRLF, ASCII, labels exist, parentheses balance', () => {
    assert.ok(!/(^|[^\r])\n/.test(text));
    assert.ok(/^[\x00-\x7F]*$/.test(text));
    const labels = new Set([...text.matchAll(/^:(\w+)/gm)].map((m) => m[1].toLowerCase()));
    for (const m of text.matchAll(/goto\s+:(\w+)/gi)) assert.ok(labels.has(m[1].toLowerCase()), `missing :${m[1]}`);
    const noEcho = text.split(/\r?\n/).filter((l) => !/^\s*(echo|rem)\b/i.test(l)).join('\n');
    assert.equal((noEcho.match(/\(/g) || []).length, (noEcho.match(/\)/g) || []).length);
  });
  test('cannot delete data and does not seed or reset', () => {
    for (const bad of [/\bdel\b/i, /\brmdir\b/i, /\brd\s/i, /docker\s+rm\b/i, /volume/i, /compose\b.*\bdown\b/i, /db:reset/i, /db:seed/i, /\bdrop\b/i, /Remove-Item/i, /taskkill/i]) {
      assert.ok(!bad.test(code), `must not match ${bad}`);
    }
  });
  test('builds, migrates, then serves on 5000 in production mode', () => {
    assert.match(code, /npm run db:migrate/);
    assert.match(code, /npm run build/);
    assert.match(code, /NODE_ENV=production/);
    assert.ok(code.indexOf('db:migrate') < code.indexOf('npm run build') && code.indexOf('npm run build') < code.indexOf('npm start'));
    assert.match(code, /localhost:5000/);
  });
});

describe('Dockerfile (static)', () => {
  const d = read('Dockerfile');
  test('multi-stage, production deps only, non-root, healthcheck, no baked-in secrets', () => {
    assert.match(d, /FROM node:22-alpine AS web/);
    assert.match(d, /npm run build/);
    assert.match(d, /npm ci --omit=dev/);
    assert.match(d, /^USER node$/m);
    assert.match(d, /HEALTHCHECK/);
    assert.doesNotMatch(d.split('\n').filter((l) => !l.startsWith('#')).join('\n'), /JWT_SECRET|PASSWORD=|DATABASE_URL=postgres/i);
  });
  test('.dockerignore keeps node_modules and .env files out of the image', () => {
    const i = read('.dockerignore');
    assert.match(i, /\*\*\/node_modules/);
    assert.match(i, /\*\*\/\.env\b/);
  });
  test('the server finds the built web app where the Dockerfile puts it', () => {
    const server = read('backend/src/server.js');
    assert.match(server, /\.\.\/\.\.\/frontend\/dist/); // /app/backend/src -> /app/frontend/dist
  });
});
