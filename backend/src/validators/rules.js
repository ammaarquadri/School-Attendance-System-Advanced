// Tiny validation toolkit (no dependencies). Usage:
//   const data = parse(req.body, { name: str({ min: 2, max: 120 }), age: int({ min: 1, optional: true }) });
// Throws ApiError(400, VALIDATION_ERROR) with details.fields = { name: "..." } when anything is wrong.
import { ApiError } from '../utils/errors.js';
import { isValidIsoDate } from '../utils/dates.js';
import { normalizePhone } from '../utils/phone.js';

const isBlank = (v) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');

// Wraps a type check with the shared required / optional / nullable behaviour.
function rule(opts, check) {
  return (raw, label) => {
    if (isBlank(raw)) {
      if (raw === undefined && opts.default !== undefined) return { value: opts.default };
      if (opts.nullable && (raw === null || raw === '' || (typeof raw === 'string' && raw.trim() === ''))) return { value: null };
      if (opts.optional || opts.nullable) return { value: undefined };
      return { error: `${label} is required` };
    }
    return check(raw, label);
  };
}

export const str = (o = {}) => rule(o, (raw, label) => {
  if (typeof raw !== 'string') return { error: `${label} must be text` };
  let v = raw.trim();
  if (o.lower) v = v.toLowerCase();
  if (o.upper) v = v.toUpperCase();
  if (o.min && v.length < o.min) return { error: `${label} must be at least ${o.min} characters` };
  if (o.max && v.length > o.max) return { error: `${label} must be at most ${o.max} characters` };
  if (o.pattern && !o.pattern.test(v)) return { error: o.patternMessage || `${label} has an invalid format` };
  return { value: v };
});

export const int = (o = {}) => rule(o, (raw, label) => {
  const n = typeof raw === 'number' ? raw : (/^-?\d+$/.test(String(raw).trim()) ? Number(raw) : NaN);
  if (!Number.isSafeInteger(n)) return { error: `${label} must be a whole number` };
  if (o.min !== undefined && n < o.min) return { error: `${label} must be at least ${o.min}` };
  if (o.max !== undefined && n > o.max) return { error: `${label} must be at most ${o.max}` };
  return { value: n };
});

export const oneOf = (values, o = {}) => rule(o, (raw, label) => {
  const v = typeof raw === 'string' && o.caseInsensitive ? raw.trim().toUpperCase() : raw;
  return values.includes(v) ? { value: v } : { error: `${label} must be one of: ${values.join(', ')}` };
});

export const isoDate = (o = {}) => rule(o, (raw, label) =>
  (isValidIsoDate(raw) ? { value: raw } : { error: `${label} must be a valid date in YYYY-MM-DD format` }));

export const bool = (o = {}) => rule(o, (raw, label) => {
  if (raw === true || raw === 'true' || raw === '1' || raw === 1) return { value: true };
  if (raw === false || raw === 'false' || raw === '0' || raw === 0) return { value: false };
  return { error: `${label} must be true or false` };
});

/** WhatsApp / phone number, normalised to E.164. */
export const phone = (o = {}) => rule(o, (raw, label) => {
  const r = normalizePhone(typeof raw === 'string' ? raw : String(raw), o.countryCode);
  return r.ok ? { value: r.value } : { error: `${label} must be a valid phone number with country code, e.g. +919876543210` };
});

const LABELS = (key) => key.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase()).replace(/\bId\b/, 'ID');

export function parse(input, spec) {
  if (input === undefined || input === null) input = {};
  if (typeof input !== 'object' || Array.isArray(input)) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Request body must be a JSON object');
  }
  const out = {};
  const fields = {};
  for (const [key, fn] of Object.entries(spec)) {
    const r = fn(input[key], LABELS(key));
    if (r.error) fields[key] = r.error;
    else if (r.value !== undefined) out[key] = r.value;
  }
  const keys = Object.keys(fields);
  if (keys.length) {
    const first = keys.slice(0, 3).map((k) => fields[k]).join('; ');
    throw new ApiError(400, 'VALIDATION_ERROR', `Validation failed: ${first}${keys.length > 3 ? '; ...' : ''}`, { fields });
  }
  return out;
}

/** Validates the attendance payload shared by teacher submit and admin override. */
export function parseAttendanceEntries(raw) {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Validation failed: attendance must be a non-empty list', { fields: { attendance: 'attendance must be a non-empty list' } });
  }
  if (raw.length > 500) throw new ApiError(400, 'VALIDATION_ERROR', 'Too many attendance entries (maximum 500)');
  const seen = new Set();
  return raw.map((item, i) => {
    if (!item || typeof item !== 'object') throw new ApiError(400, 'VALIDATION_ERROR', `Attendance entry ${i + 1} is invalid`);
    const sid = typeof item.studentId === 'number' ? item.studentId : Number(item.studentId);
    if (!Number.isSafeInteger(sid) || sid <= 0) throw new ApiError(400, 'VALIDATION_ERROR', `Attendance entry ${i + 1}: studentId must be a positive whole number`);
    if (item.status !== 'PRESENT' && item.status !== 'ABSENT') {
      throw new ApiError(400, 'INVALID_STATUS', `Attendance entry ${i + 1}: status must be PRESENT or ABSENT`, { studentId: sid });
    }
    if (seen.has(sid)) throw new ApiError(400, 'DUPLICATE_STUDENT', `Student ${sid} appears more than once in the attendance list`, { studentId: sid });
    seen.add(sid);
    return { studentId: sid, status: item.status };
  });
}

/** Path parameter such as /classes/:id -> positive integer, otherwise 404 (avoids leaking DB errors). */
export function idParam(value) {
  const n = /^\d{1,9}$/.test(String(value)) ? Number(value) : NaN;
  if (!Number.isSafeInteger(n) || n <= 0) throw new ApiError(404, 'NOT_FOUND', 'Not found');
  return n;
}

export function pageQuery(query, { defaultSize = 25, maxSize = 100 } = {}) {
  const q = parse(query, { page: int({ min: 1, max: 1_000_000, default: 1, optional: true }), pageSize: int({ min: 1, max: maxSize, default: defaultSize, optional: true }) });
  return { page: q.page ?? 1, pageSize: q.pageSize ?? defaultSize };
}

/** Password-like text: required, NOT trimmed or altered. */
export const secret = (o = {}) => rule(o, (raw, label) => {
  if (typeof raw !== 'string') return { error: `${label} must be text` };
  if (raw.length > (o.max || 200)) return { error: `${label} is too long` };
  return { value: raw };
});

/** Optional list of positive integers, e.g. classIds. */
export const intList = (o = {}) => rule(o, (raw, label) => {
  if (!Array.isArray(raw) || raw.length > (o.max || 50) || !raw.every((n) => Number.isSafeInteger(n) && n > 0)) {
    return { error: `${label} must be a list of IDs` };
  }
  return { value: [...new Set(raw)] };
});
