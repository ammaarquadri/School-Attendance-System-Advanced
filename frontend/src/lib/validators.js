// Client-side checks that mirror the backend rules, so people get instant feedback.
// The backend remains the authority: server-side field errors are shown too (see lib/errors.js).
import { isValidIsoDate } from './dates.js';

const byteLength = (s) => new TextEncoder().encode(s).length;

export const required = (v, label) => (String(v ?? '').trim() ? '' : `${label} is required`);

export function validateName(v, label = 'Name') {
  const s = String(v ?? '').trim();
  if (!s) return `${label} is required`;
  if (s.length < 2) return `${label} must be at least 2 characters`;
  if (s.length > 120) return `${label} must be at most 120 characters`;
  return '';
}

/** Returns an E.164 string or null when the number cannot be understood (same rule as the backend). */
export function normalizePhone(input, countryCode = '+91') {
  const raw = String(input ?? '').trim();
  if (!raw) return null;
  const digits = raw.replace(/[\s\-().]/g, '');
  if (/^\+\d{8,15}$/.test(digits)) return digits;
  if (/^00\d{8,15}$/.test(digits)) return `+${digits.slice(2)}`;
  if (/^\d{10}$/.test(digits)) return `${countryCode}${digits}`;
  if (/^0\d{10}$/.test(digits)) return `${countryCode}${digits.slice(1)}`;
  return null;
}

export function validatePhone(v, { required: req = false, label = 'Phone number' } = {}) {
  const s = String(v ?? '').trim();
  if (!s) return req ? `${label} is required` : '';
  return normalizePhone(s) ? '' : `${label} must be a 10-digit number or include a country code, e.g. +919876543210`;
}

export function validateUsername(v) {
  const s = String(v ?? '').trim();
  if (!s) return 'Username is required';
  if (s.length < 3) return 'Username must be at least 3 characters';
  if (s.length > 30) return 'Username must be at most 30 characters';
  if (!/^[A-Za-z0-9._-]+$/.test(s)) return 'Use only letters, numbers, dot, dash and underscore';
  return '';
}

export function validatePassword(v, { username = '' } = {}) {
  const s = String(v ?? '');
  if (!s) return 'Password is required';
  if (s.length < 8) return 'Password must be at least 8 characters';
  if (byteLength(s) > 72) return 'Password is too long (72 bytes maximum)';
  if (!/[A-Za-z]/.test(s) || !/\d/.test(s)) return 'Password must contain at least one letter and one number';
  if (username && s.toLowerCase() === String(username).toLowerCase()) return 'Password must not be the same as the username';
  return '';
}

export function validateIsoDate(v, label = 'Date') {
  if (!String(v ?? '').trim()) return `${label} is required`;
  return isValidIsoDate(v) ? '' : `${label} is not a valid date`;
}

export function validateClass({ standard, division, academicYear }) {
  const errors = {};
  const std = String(standard ?? '').trim(); const div = String(division ?? '').trim();
  if (!std) errors.standard = 'Standard is required';
  else if (!/^[A-Za-z0-9]{1,10}$/.test(std)) errors.standard = 'Letters and numbers only (max 10)';
  if (!div) errors.division = 'Division is required';
  else if (!/^[A-Za-z0-9]{1,5}$/.test(div)) errors.division = 'Letters and numbers only (max 5)';
  const y = String(academicYear ?? '').trim();
  if (y) {
    const m = /^(\d{4})-(\d{4})$/.exec(y);
    if (!m) errors.academicYear = 'Use the format 2026-2027';
    else if (Number(m[2]) !== Number(m[1]) + 1) errors.academicYear = 'Years must be consecutive, e.g. 2026-2027';
  }
  return errors;
}

export function validateStudent({ name, classId, rollNumber, parentWhatsappNumber, guardianPhone }) {
  const errors = {};
  const n = validateName(name, 'Student name'); if (n) errors.name = n;
  if (!classId) errors.classId = 'Select a class';
  if (String(rollNumber ?? '').trim() && !/^\d{1,4}$/.test(String(rollNumber).trim())) errors.rollNumber = 'Roll number must be a whole number up to 9999';
  const p = validatePhone(parentWhatsappNumber, { label: 'Parent WhatsApp number' }); if (p) errors.parentWhatsappNumber = p;
  const g = validatePhone(guardianPhone, { label: 'Guardian phone' }); if (g) errors.guardianPhone = g;
  return errors;
}

export function validateHoliday({ date, name }) {
  const errors = {};
  const d = validateIsoDate(date, 'Date'); if (d) errors.date = d;
  const n = String(name ?? '').trim();
  if (n.length < 2) errors.name = 'Holiday name must be at least 2 characters';
  else if (n.length > 100) errors.name = 'Holiday name must be at most 100 characters';
  return errors;
}

export const OVERRIDE_REASON_MIN = 5;
export function validateOverrideReason(v) {
  const s = String(v ?? '').trim();
  if (!s) return 'A reason is required for every correction';
  if (s.length < OVERRIDE_REASON_MIN) return `Please give a little more detail (at least ${OVERRIDE_REASON_MIN} characters)`;
  if (s.length > 500) return 'Reason must be at most 500 characters';
  return '';
}

export const hasErrors = (errors) => Object.values(errors).some(Boolean);
