// Date helpers. All "school dates" are plain YYYY-MM-DD strings in the school's timezone.
// Never derive "today" with toISOString() (that is the UTC date).
import { env } from '../config/env.js';

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isValidIsoDate(s) {
  if (typeof s !== 'string') return false;
  const m = ISO.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

/** Current school date (YYYY-MM-DD) in the configured timezone. `now` is injectable for tests. */
export function todayInSchoolTz(now = new Date(), timeZone = env.schoolTimezone) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const get = (t) => parts.find((p) => p.type === t).value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function addDays(iso, n) {
  const m = ISO.exec(iso);
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3] + n));
  return d.toISOString().slice(0, 10); // safe: constructed in UTC from a plain date
}

/** 0 = Sunday ... 6 = Saturday for a plain date. */
export function dayOfWeek(iso) {
  const m = ISO.exec(iso);
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).getUTCDay();
}
