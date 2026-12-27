// Request schemas. Functions of `config` because phone parsing depends on DEFAULT_COUNTRY_CODE.
import { str, int, oneOf, isoDate, phone, secret, intList } from './rules.js';
import { ApiError } from '../utils/errors.js';

const STATUS = ['ACTIVE', 'INACTIVE'];
const YEAR = /^\d{4}-\d{4}$/;

export const classSchema = {
  standard: str({ min: 1, max: 10, pattern: /^[A-Za-z0-9]+$/, patternMessage: 'Standard may contain only letters and numbers' }),
  division: str({ min: 1, max: 5, upper: true, pattern: /^[A-Za-z0-9]+$/, patternMessage: 'Division may contain only letters and numbers' }),
  academicYear: str({ optional: true, pattern: YEAR, patternMessage: 'Academic year must look like 2026-2027' }),
  room: str({ nullable: true, max: 40 }),
  assignedTeacherId: int({ nullable: true, min: 1 }),
  status: oneOf(STATUS, { optional: true, caseInsensitive: true }),
};

export function assertAcademicYear(y) {
  const [a, b] = y.split('-').map(Number);
  if (b !== a + 1) throw new ApiError(400, 'VALIDATION_ERROR', 'Validation failed: Academic year must span consecutive years, e.g. 2026-2027', { fields: { academicYear: 'must span consecutive years' } });
}

export const studentSchema = (config) => ({
  name: str({ min: 2, max: 120 }),
  classId: int({ min: 1 }),
  rollNumber: int({ optional: true, min: 1, max: 9999 }),
  parentName: str({ nullable: true, max: 120 }),
  parentWhatsappNumber: phone({ nullable: true, countryCode: config.defaultCountryCode }),
  guardianPhone: phone({ nullable: true, countryCode: config.defaultCountryCode }),
});

export const teacherCreateSchema = (config) => ({
  username: str({ min: 3, max: 30, lower: true, pattern: /^[a-z0-9._-]+$/, patternMessage: 'Username may contain only lowercase letters, numbers, dot, dash and underscore' }),
  password: secret(),
  name: str({ min: 2, max: 120 }),
  mobileNumber: phone({ nullable: true, countryCode: config.defaultCountryCode }),
  classIds: intList({ optional: true }),
});

export const teacherUpdateSchema = (config) => ({
  name: str({ min: 2, max: 120 }),
  mobileNumber: phone({ nullable: true, countryCode: config.defaultCountryCode }),
});

export const holidaySchema = { date: isoDate(), name: str({ min: 2, max: 100 }) };

export const dateRange = { from: isoDate({ optional: true }), to: isoDate({ optional: true }) };
