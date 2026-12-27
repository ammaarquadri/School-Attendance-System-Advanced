export const classLabel = (c) => (c ? `${c.standard}-${c.division}` : '-');
export const percent = (value) => (value == null ? '-' : `${Number(value).toFixed(Number.isInteger(Number(value)) ? 0 : 1)}%`);
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const initials = (name = '') => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';
export const cx = (...parts) => parts.filter(Boolean).join(' ');
export const homeFor = (user) => (user?.role === 'ADMIN' ? '/admin' : '/teacher');

/** Phone numbers are stored as E.164 (+919876543210). Show them in a friendlier way. */
export function formatPhone(p) {
  if (!p) return '-';
  const m = /^\+91(\d{5})(\d{5})$/.exec(p);
  return m ? `+91 ${m[1]} ${m[2]}` : p;
}
