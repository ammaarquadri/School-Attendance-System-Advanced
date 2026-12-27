import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getErrorCode, getErrorMessage, getFieldErrors, retryAfterSeconds } from '../../src/lib/errors.js';
import { classLabel, formatPhone, initials, percent, plural } from '../../src/lib/format.js';

const http = (status, data, headers = {}) => ({ response: { status, data, headers } });

test('backend error text is shown as-is', () => {
  assert.equal(getErrorMessage(http(409, { error: 'Attendance for this class has already been submitted', code: 'ALREADY_SUBMITTED' })), 'Attendance for this class has already been submitted');
  assert.equal(getErrorCode(http(409, { error: 'x', code: 'ALREADY_SUBMITTED' })), 'ALREADY_SUBMITTED');
});

test('server and network failures get friendly text, never raw internals', () => {
  assert.match(getErrorMessage(http(500, { error: 'Something went wrong on our side. Please try again.' })), /Something went wrong/);
  assert.match(getErrorMessage(http(502, '<html>Bad gateway</html>')), /server had a problem/);
  assert.match(getErrorMessage({ request: {}, message: 'Network Error' }), /Cannot reach the server/);
  assert.match(getErrorMessage({ code: 'ECONNABORTED' }), /too long/);
  assert.equal(getErrorMessage(null), 'Something went wrong. Please try again.');
});

test('field errors and retry-after come from the body', () => {
  assert.deepEqual(getFieldErrors(http(400, { error: 'Validation failed', details: { fields: { name: 'is required' } } })), { name: 'is required' });
  assert.deepEqual(getFieldErrors(http(400, { error: 'x' })), {});
  assert.equal(retryAfterSeconds(http(429, { details: { retryAfterSeconds: 120 } })), 120);
  assert.equal(retryAfterSeconds(http(429, {}, { 'retry-after': '30' })), 30);
  assert.equal(retryAfterSeconds(http(429, {})), null);
});

test('format helpers', () => {
  assert.equal(classLabel({ standard: '4', division: 'B' }), '4-B');
  assert.equal(percent(80), '80%'); assert.equal(percent(66.7), '66.7%'); assert.equal(percent(null), '-');
  assert.equal(plural(1, 'student'), '1 student'); assert.equal(plural(3, 'student'), '3 students');
  assert.equal(initials('Ayesha Khan'), 'AK'); assert.equal(initials(''), '?');
  assert.equal(formatPhone('+919876543210'), '+91 98765 43210'); assert.equal(formatPhone(null), '-'); assert.equal(formatPhone('+14155550123'), '+14155550123');
});
