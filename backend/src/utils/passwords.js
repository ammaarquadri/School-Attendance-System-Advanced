import bcrypt from 'bcryptjs';

/** Returns an error message, or null when the password is acceptable. bcrypt only uses the first 72 bytes. */
export function passwordPolicyError(password, { username = '' } = {}) {
  if (typeof password !== 'string') return 'Password is required';
  if (password.length < 8) return 'Password must be at least 8 characters';
  if (Buffer.byteLength(password, 'utf8') > 72) return 'Password must be at most 72 bytes';
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return 'Password must contain at least one letter and one number';
  if (username && password.toLowerCase() === username.toLowerCase()) return 'Password must not be the same as the username';
  return null;
}

export const hashPassword = (password, rounds) => bcrypt.hash(password, rounds);
export const verifyPassword = (password, hash) => bcrypt.compare(password, hash);
