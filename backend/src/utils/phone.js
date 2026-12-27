// Parent WhatsApp numbers are stored in E.164 form (+<country><number>).
const E164 = /^\+[1-9]\d{7,14}$/;

export const isE164 = (s) => typeof s === 'string' && E164.test(s);

/**
 * Normalises user input to E.164.  "98765 43210" -> "+919876543210" (default country code applied
 * to 10-digit national numbers); "00447911123456" -> "+447911123456".
 * Returns { ok: true, value } or { ok: false }.
 */
export function normalizePhone(raw, defaultCountryCode = '+91') {
  if (typeof raw !== 'string') return { ok: false };
  let s = raw.trim().replace(/[\s\-.()]/g, '');
  if (s.startsWith('00')) s = `+${s.slice(2)}`;
  if (!s.startsWith('+')) {
    const cc = defaultCountryCode.replace('+', '');
    if (/^\d{10}$/.test(s)) s = `+${cc}${s}`;
    else if (new RegExp(`^${cc}\\d{10}$`).test(s)) s = `+${s}`;
    else return { ok: false };
  }
  return E164.test(s) ? { ok: true, value: s } : { ok: false };
}
