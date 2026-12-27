// All school dates are calendar dates in the SCHOOL timezone (default Asia/Kolkata), never the browser's
// or UTC's. The backend is the authority for "today"; this module only formats and does date arithmetic
// without ever passing through the local timezone.
export const SCHOOL_TIMEZONE = (typeof import.meta !== 'undefined' && import.meta.env?.VITE_SCHOOL_TIMEZONE) || 'Asia/Kolkata';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isValidIsoDate(value) {
  const m = ISO.exec(String(value ?? ''));
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

// The server is the authority for the time. SystemContext measures how far this computer's clock is from the server and
// stores it here, so a PC with a wrong clock or timezone still shows (and sends) the correct school date.
let clockOffsetMs = 0;
export const setClockOffset = (ms) => { clockOffsetMs = Number.isFinite(ms) ? ms : 0; };
export const getClockOffset = () => clockOffsetMs;
/** The current instant according to the server. */
export const schoolNow = () => new Date(Date.now() + clockOffsetMs);

/** Today's calendar date (YYYY-MM-DD) in the school timezone. */
export function todayInSchoolTz(now = schoolNow(), timeZone = SCHOOL_TIMEZONE) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const get = (t) => parts.find((p) => p.type === t).value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function addDays(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** "21 Nov 2026" */
export function formatDate(iso) {
  if (!isValidIsoDate(iso)) return iso ? String(iso) : '-';
  const [y, m, d] = iso.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

/** "Saturday, 21 November 2026" */
export function formatLongDate(iso) {
  if (!isValidIsoDate(iso)) return iso ? String(iso) : '-';
  const [y, m, d] = iso.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return `${DAYS_LONG[dow]}, ${d} ${MONTHS_LONG[m - 1]} ${y}`;
}

export const weekdayShort = (iso) => DAYS_LONG[new Date(`${iso}T00:00:00Z`).getUTCDay()].slice(0, 3);

/** Timestamp (ISO string from the API) -> "21 Nov 2026, 10:30 am" in the school timezone. */
export function formatDateTime(ts, timeZone = SCHOOL_TIMEZONE) {
  if (!ts) return '-';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '-';
  const date = new Intl.DateTimeFormat('en-GB', { timeZone, day: 'numeric', month: 'short', year: 'numeric' }).format(d);
  const time = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit', hour12: true }).format(d).toLowerCase();
  return `${date}, ${time}`;
}

export function formatTime(ts, timeZone = SCHOOL_TIMEZONE) {
  if (!ts) return '-';
  return new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(ts)).toLowerCase();
}
