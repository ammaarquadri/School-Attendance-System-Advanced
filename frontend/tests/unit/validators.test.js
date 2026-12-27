import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as v from '../../src/lib/validators.js';

test('phone numbers normalise like the backend', () => {
  assert.equal(v.normalizePhone('98765 43210'), '+919876543210');
  assert.equal(v.normalizePhone('09876543210'), '+919876543210');
  assert.equal(v.normalizePhone('+1 (415) 555-0123'), '+14155550123');
  assert.equal(v.normalizePhone('00919876543210'), '+919876543210');
  assert.equal(v.normalizePhone('12345'), null);
  assert.equal(v.normalizePhone('abcdefghij'), null);
  assert.equal(v.normalizePhone(''), null);
});

test('phone validation: optional unless required', () => {
  assert.equal(v.validatePhone(''), '');
  assert.match(v.validatePhone('', { required: true }), /required/);
  assert.match(v.validatePhone('123'), /10-digit/);
  assert.equal(v.validatePhone('9876543210'), '');
});

test('password policy mirrors the backend', () => {
  assert.match(v.validatePassword(''), /required/);
  assert.match(v.validatePassword('short1'), /8 characters/);
  assert.match(v.validatePassword('onlyletters'), /letter and one number/);
  assert.match(v.validatePassword('12345678'), /letter and one number/);
  assert.match(v.validatePassword('x1'.repeat(40)), /too long/);
  assert.match(v.validatePassword('Teacher1X', { username: 'teacher1x' }), /same as the username/);
  assert.equal(v.validatePassword('School@123'), '');
});

test('username rules', () => {
  assert.match(v.validateUsername('ab'), /3 characters/);
  assert.match(v.validateUsername('has space'), /only letters/);
  assert.match(v.validateUsername('x'.repeat(31)), /30/);
  assert.equal(v.validateUsername('mrs.sharma-2'), '');
});

test('class validation', () => {
  assert.deepEqual(v.validateClass({ standard: '5', division: 'A', academicYear: '' }), {});
  assert.ok(v.validateClass({ standard: '', division: '' }).standard);
  assert.ok(v.validateClass({ standard: '5 ', division: 'A!' }).division);
  assert.match(v.validateClass({ standard: '5', division: 'A', academicYear: '2026-2030' }).academicYear, /consecutive/);
  assert.match(v.validateClass({ standard: '5', division: 'A', academicYear: '26-27' }).academicYear, /format/);
});

test('student validation', () => {
  assert.deepEqual(v.validateStudent({ name: 'Asha Rao', classId: 3, rollNumber: '', parentWhatsappNumber: '9876543210' }), {});
  const e = v.validateStudent({ name: 'A', classId: '', rollNumber: 'x1', parentWhatsappNumber: '12', guardianPhone: 'zz' });
  assert.deepEqual(Object.keys(e).sort(), ['classId', 'guardianPhone', 'name', 'parentWhatsappNumber', 'rollNumber']);
});

test('holiday validation', () => {
  assert.deepEqual(v.validateHoliday({ date: '2027-01-26', name: 'Republic Day' }), {});
  assert.ok(v.validateHoliday({ date: '2027-02-30', name: 'x' }).date);
  assert.ok(v.validateHoliday({ date: '', name: '' }).name);
});

test('override reason is mandatory in the UI', () => {
  assert.match(v.validateOverrideReason(''), /required/);
  assert.match(v.validateOverrideReason('   '), /required/);
  assert.match(v.validateOverrideReason('ok'), /more detail/);
  assert.equal(v.validateOverrideReason('Parent called, child was present'), '');
  assert.match(v.validateOverrideReason('x'.repeat(501)), /500/);
});

test('hasErrors', () => {
  assert.equal(v.hasErrors({ a: '', b: '' }), false);
  assert.equal(v.hasErrors({ a: '', b: 'bad' }), true);
});
