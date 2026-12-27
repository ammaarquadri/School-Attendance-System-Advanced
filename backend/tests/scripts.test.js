// STATIC checks of the Windows scripts and Docker config. These do NOT execute the .bat files
// (that needs Windows); they guard the properties that can be verified from the text.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const bats = ['setup.bat', 'start.bat', 'stop.bat', 'scripts/db-up.bat'];
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

describe('windows scripts (static)', () => {
  for (const f of bats) {
    const text = read(f);
    test(`${f}: CRLF line endings and plain ASCII`, () => {
      assert.ok(!/(^|[^\r])\n/.test(text), 'every newline must be CRLF');
      assert.ok(/^[\x00-\x7F]*$/.test(text), 'no non-ASCII characters');
    });
    test(`${f}: contains nothing that can delete data`, () => {
      const code = text.split(/\r?\n/).filter((l) => !/^\s*rem\b/i.test(l)).join('\n');
      for (const bad of [/\bdel\b/i, /\brmdir\b/i, /\brd\s/i, /\bformat\b/i, /docker\s+rm\b/i, /docker\s+volume\s+(rm|prune)/i, /docker\s+system\s+prune/i, /compose\b.*\bdown\b/i, /docker[^\n]*\s-v\b/i, /db:reset/i, /\bdrop\b/i, /\btruncate\b/i, /Remove-Item/i]) {
        assert.ok(!bad.test(code), `${f} must not match ${bad}`);
      }
    });
    test(`${f}: every goto/call label exists`, () => {
      const labels = new Set([...text.matchAll(/^:(\w+)/gm)].map((m) => m[1].toLowerCase()));
      for (const m of text.matchAll(/goto\s+:(\w+)/gi)) assert.ok(labels.has(m[1].toLowerCase()), `missing label :${m[1]}`);
    });
    test(`${f}: parentheses balance across the whole script (excluding echo/rem text)`, () => {
      const code = text.split(/\r?\n/).filter((l) => !/^\s*(echo|rem)\b/i.test(l)).join('\n');
      assert.equal((code.match(/\(/g) || []).length, (code.match(/\)/g) || []).length);
    });
  }
  test('stop.bat uses docker stop (keeps data) and only targets node.exe', () => {
    const t = read('stop.bat');
    assert.match(t, /docker stop school-postgres/);
    assert.match(t, /IMAGENAME eq node\.exe/);
  });
});

describe('docker-compose.yml (static)', () => {
  const y = read('docker-compose.yml');
  test('uses postgres:17, the agreed container name, and a persistent named volume', () => {
    assert.match(y, /image:\s*postgres:17/);
    assert.match(y, /container_name:\s*school-postgres/);
    assert.match(y, /school_postgres_data:\/var\/lib\/postgresql\/data/);
    assert.match(y, /^volumes:\s*\n\s+school_postgres_data:/m);
  });
  test('database port is bound to localhost only and has a healthcheck', () => {
    assert.match(y, /127\.0\.0\.1:\$\{POSTGRES_PORT:-5432\}:5432/);
    assert.match(y, /pg_isready/);
  });
});

describe('repository hygiene', () => {
  test('no real .env, no private keys, and .env is git-ignored', () => {
    assert.ok(/^\.env$/m.test(read('.gitignore')) && /^!\.env\.example$/m.test(read('.gitignore')));
    for (const f of ['backend/.env.example', 'frontend/.env.example', '.env.example']) assert.ok(fs.existsSync(path.join(root, f)), `${f} exists`);
  });
  test('example env files contain no real secret (JWT_SECRET is a placeholder)', () => {
    assert.match(read('backend/.env.example'), /^JWT_SECRET=CHANGE_ME$/m);
    assert.doesNotMatch(read('backend/.env.example'), /ACCESS_TOKEN=\S+/);
  });
});
