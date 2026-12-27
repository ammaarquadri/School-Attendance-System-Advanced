import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, formatDate, formatDateTime, formatLongDate, isValidIsoDate, todayInSchoolTz, weekdayShort, formatTime } from '../../src/lib/dates.js';

test('todayInSchoolTz uses Asia/Kolkata, not UTC (B10)', () => {
  // 19:00 UTC on 20 Nov is 00:30 on 21 Nov in India
  assert.equal(todayInSchoolTz(new Date('2026-11-20T19:00:00Z')), '2026-11-21');
  assert.equal(todayInSchoolTz(new Date('2026-11-20T18:29:00Z')), '2026-11-20');
  assert.equal(todayInSchoolTz(new Date('2026-12-31T20:00:00Z')), '2027-01-01');
  // an explicit other zone still works
  assert.equal(todayInSchoolTz(new Date('2026-11-20T19:00:00Z'), 'UTC'), '2026-11-20');
});

test('addDays is timezone independent and handles month/year/leap boundaries', () => {
  assert.equal(addDays('2026-11-30', 1), '2026-12-01');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
});

test('date validation rejects impossible dates', () => {
  assert.equal(isValidIsoDate('2026-02-30'), false);
  assert.equal(isValidIsoDate('2026-13-01'), false);
  assert.equal(isValidIsoDate('21-11-2026'), false);
  assert.equal(isValidIsoDate(''), false);
  assert.equal(isValidIsoDate(null), false);
  assert.equal(isValidIsoDate('2028-02-29'), true);
});

test('formatting never shifts the calendar day', () => {
  assert.equal(formatDate('2026-11-21'), '21 Nov 2026');
  assert.equal(formatDate('2027-01-05'), '5 Jan 2027');
  assert.equal(formatLongDate('2026-11-21'), 'Saturday, 21 November 2026');
  assert.equal(weekdayShort('2026-11-22'), 'Sun');
  assert.equal(formatDate('garbage'), 'garbage');
  assert.equal(formatDate(null), '-');
});

test('timestamps are rendered in school time', () => {
  assert.equal(formatDateTime('2026-11-21T05:00:00Z'), '21 Nov 2026, 10:30 am');
  assert.equal(formatDateTime('2026-11-20T19:00:00Z'), '21 Nov 2026, 12:30 am');
  assert.equal(formatTime('2026-11-21T10:00:00Z'), '3:30 pm');
  assert.equal(formatDateTime(null), '-');
  assert.equal(formatDateTime('not a date'), '-');
});

test('clock offset: the server clock wins over a wrong PC clock', async () => {
  const { setClockOffset, getClockOffset, schoolNow } = await import('../../src/lib/dates.js');
  try {
    setClockOffset(2 * 24 * 3600 * 1000); // this PC is two days behind the server
    assert.ok(Math.abs(schoolNow().getTime() - (Date.now() + 2 * 24 * 3600 * 1000)) < 50);
    assert.equal(todayInSchoolTz(), todayInSchoolTz(new Date(Date.now() + 2 * 24 * 3600 * 1000)));
    setClockOffset(NaN);
    assert.equal(getClockOffset(), 0, 'garbage offsets are ignored');
  } finally { setClockOffset(0); }
});
