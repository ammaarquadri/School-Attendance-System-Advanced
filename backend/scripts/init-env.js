// Creates .env files from .env.example when missing and replaces a missing/weak JWT_SECRET.
// Never overwrites any other value in an existing .env.   Usage: node scripts/init-env.js
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEAK = new Set(['', 'CHANGE_ME', 'replace_with_a_long_random_secret', 'school_attendance_dev_secret_change_this_to_a_long_random_string_2026']);

export function initEnv(dir = root, log = console.log) {
  const target = path.join(dir, '.env');
  const example = path.join(dir, '.env.example');
  let text;
  if (!fs.existsSync(target)) {
    text = fs.readFileSync(example, 'utf8');
    log('Created backend/.env from .env.example');
  } else {
    text = fs.readFileSync(target, 'utf8');
  }
  const m = /^JWT_SECRET=(.*)$/m.exec(text);
  const current = m ? m[1].trim() : '';
  if (WEAK.has(current) || current.length < 32) {
    const secret = crypto.randomBytes(48).toString('hex');
    text = m ? text.replace(/^JWT_SECRET=.*$/m, `JWT_SECRET=${secret}`) : `${text.trimEnd()}\nJWT_SECRET=${secret}\n`;
    log('Generated a new random JWT_SECRET.');
  } else {
    log('Existing JWT_SECRET kept.');
  }
  fs.writeFileSync(target, text, { mode: 0o600 });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) initEnv();
