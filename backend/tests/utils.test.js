import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isValidIsoDate, todayInSchoolTz, addDays, dayOfWeek } from '../src/utils/dates.js';
import { buildAbsenceMessage, formatSchoolDate } from '../src/utils/messages.js';
import { isWeakSecret } from '../src/config/env.js';
import { initEnv } from '../scripts/init-env.js';

describe('school dates', () => {
  test('today uses the school timezone, not UTC (fixes the original toISOString bug)', () => {
    const instant = new Date('2026-11-20T20:30:00Z'); // 02:00 on 21 Nov in India, still 20 Nov in UTC
    assert.equal(instant.toISOString().slice(0, 10), '2026-11-20');
    assert.equal(todayInSchoolTz(instant, 'Asia/Kolkata'), '2026-11-21');
    assert.equal(todayInSchoolTz(instant, 'UTC'), '2026-11-20');
    assert.equal(todayInSchoolTz(new Date('2026-11-21T18:29:59Z'), 'Asia/Kolkata'), '2026-11-21');
    assert.equal(todayInSchoolTz(new Date('2026-11-21T18:30:00Z'), 'Asia/Kolkata'), '2026-11-22');
  });
  test('isValidIsoDate rejects garbage and impossible dates', () => {
    for (const bad of ['banana', '', null, undefined, 20261121, '2026-13-01', '2026-02-30', '2026-2-3', '2026-11-21T00:00:00Z', '21-11-2026']) assert.equal(isValidIsoDate(bad), false, String(bad));
    for (const ok of ['2026-11-21', '2028-02-29', '2026-12-31']) assert.equal(isValidIsoDate(ok), true, ok);
    assert.equal(isValidIsoDate('2027-02-29'), false);
  });
  test('addDays and dayOfWeek handle month/year boundaries', () => {
    assert.equal(addDays('2026-12-31', 1), '2027-01-01');
    assert.equal(addDays('2026-03-01', -1), '2026-02-28');
    assert.equal(dayOfWeek('2026-11-21'), 6); // Saturday
    assert.equal(dayOfWeek('2026-11-22'), 0); // Sunday
  });
});

describe('parent message', () => {
  test('matches the PDF template with the configured school', () => {
    assert.equal(formatSchoolDate('2026-11-05'), '5 Nov 2026');
    assert.equal(buildAbsenceMessage({ studentName: 'Riya Khan', standard: '1', division: 'A', date: '2026-11-19', schoolName: 'Test School' }),
      'Dear Parent, your child Riya Khan, Class 1-A, has been marked absent on 19 Nov 2026. Please contact the school if required. Regards, Test School.');
  });
});

describe('secrets and env files', () => {
  test('known-weak / short secrets are flagged, including the one shipped in the original ZIP', () => {
    assert.ok(isWeakSecret(undefined) && isWeakSecret('short') && isWeakSecret('CHANGE_ME'));
    assert.ok(isWeakSecret('school_attendance_dev_secret_change_this_to_a_long_random_string_2026'));
    assert.ok(!isWeakSecret('a'.repeat(64)));
  });
  test('init-env creates .env with a strong random secret, keeps other values, never rotates a good secret', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'env-'));
    fs.writeFileSync(path.join(dir, '.env.example'), 'PORT=5000\nJWT_SECRET=CHANGE_ME\nDATABASE_URL=postgresql://x\n');
    const q = () => {};
    initEnv(dir, q);
    const first = fs.readFileSync(path.join(dir, '.env'), 'utf8');
    const secret = /^JWT_SECRET=(.*)$/m.exec(first)[1];
    assert.match(secret, /^[0-9a-f]{96}$/);
    assert.match(first, /DATABASE_URL=postgresql:\/\/x/);
    initEnv(dir, q);
    assert.equal(fs.readFileSync(path.join(dir, '.env'), 'utf8'), first, 'second run changes nothing');
    // user customised other values + weak secret -> only the secret is replaced
    fs.writeFileSync(path.join(dir, '.env'), 'PORT=7777\nJWT_SECRET=school_attendance_dev_secret_change_this_to_a_long_random_string_2026\n');
    initEnv(dir, q);
    const third = fs.readFileSync(path.join(dir, '.env'), 'utf8');
    assert.match(third, /PORT=7777/);
    assert.doesNotMatch(third, /school_attendance_dev_secret/);
    if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(dir, '.env')).mode & 0o077, 0, '.env is owner-only');
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
