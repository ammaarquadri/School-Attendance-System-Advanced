# Database documentation (PostgreSQL)

Managed by numbered SQL files in `backend/database/migrations/`, applied by `backend/database/migrate.js`
(`schema_migrations` table records version + SHA-256 checksum; editing an applied file is refused;
each file runs in one transaction; an advisory lock stops two runners racing).

| Migration | Content |
|---|---|
| `001_initial_schema.sql` | The original 9 tables, byte-identical to the first version (so existing installs are recognised) |
| `002_integrity_audit_notifications.sql` | Constraints, timestamps, audit tables, notification lifecycle, triggers (below) |
| `003_user_sessions.sql` | `user_sessions` for server-side login sessions and logout (Phase 6); additive and idempotent |

## Tables
| Table | Purpose / key rules |
|---|---|
| `users` | Login accounts. `role` ADMIN/TEACHER, `status` ACTIVE/INACTIVE (CHECK), bcrypt `password_hash`, `full_name`, `must_change_password`, `last_login_at`, `is_demo`. Username unique **case-insensitively**. |
| `teachers`, `admins` | Profile per user (1:1, `user_id` unique). |
| `classes` | `standard`+`division` unique, `academic_year` (`YYYY-YYYY`), `room`, `assigned_teacher_id`, `status`, `is_demo`. |
| `students` | Belongs to a class. Roll number unique **among ACTIVE students** of a class (a deactivated student's number can be reused). Parent name / WhatsApp number, `guardian_phone`, `status`, `deactivated_at`. **Never hard-deleted once attendance exists** (FK). `standard`/`division` columns were removed (they duplicated `classes`). |
| `holidays` | One row per date (unique). |
| `attendance_sessions` | One row per class per date (`UNIQUE(class_id, attendance_date)`) - the concurrency anchor. Status COMPLETED / OVERRIDDEN. |
| `attendance` | One row per student per class per date (`UNIQUE(student_id, class_id, attendance_date)`), PRESENT/ABSENT, `correction_flag`, `updated_by_user_id`. |
| `attendance_audit_log` | **Append-only.** Every admin create/override: old value, new value, mandatory reason, admin, time. |
| `audit_log` | **Append-only.** Generic trail for admin management actions (JSONB details). |
| `whatsapp_notifications` | One per absent attendance row. Status QUEUED/SENT/FAILED/CANCELLED, `provider` (`simulated` = no real message), `failure_reason`, `attempts`, `last_attempt_at`, `dedup_key`. |
| `user_sessions` | One row per sign-in (migration 003): `session_id` (UUID, the `sid` claim of the token), `expires_at`, `revoked_at` + `revoked_reason` (both set or both empty, CHECK), `last_seen_at` (updated at most every 5 min), `ip_address`, `user_agent`. Deleted with the user; ended/expired rows older than 7 days are purged at login. |
| `schema_migrations` | Migration bookkeeping. |

## Rules enforced by the database itself
- No second attendance row for a student/class/date; no second session for a class/date (concurrent submissions: exactly one succeeds - tested with 12 parallel transactions).
- **Holiday guard** trigger: sessions/attendance cannot be inserted on a holiday (also on upsert). The API still validates independently.
- **Notification dedup**: `dedup_key = absence:<student_id>:<date>` is set by a trigger (callers cannot choose it) and is UNIQUE; `attendance_id` is UNIQUE too. Retrying a submission cannot create a second message.
- Audit tables reject UPDATE/DELETE. Blank reasons rejected.
- Status columns have CHECK constraints. Attendance statuses: PRESENT/ABSENT only (Late/Excused deferred; add by a new migration).
- `updated_at` maintained by trigger.

## Notes
- WhatsApp number format is validated by the API (Phase 3), not by a DB CHECK, so legacy rows with unusual numbers can still be updated. Invalid/missing numbers produce a FAILED notification with a reason.
- A holiday added *after* attendance exists for that date does not remove the attendance; later inserts for that date are blocked.
- `is_demo` marks seeded sample data (users, classes, students, holidays).
- Dates are `DATE` columns returned as `YYYY-MM-DD` strings; "today" is computed in `SCHOOL_TIMEZONE` (default Asia/Kolkata).

## Seed (`npm run db:seed`)
Idempotent; inserts only missing rows; never resets passwords or deletes anything; refuses to run when `NODE_ENV=production`.
Creates: admin + teachers 1-3, classes 1-A / 1-B / 2-A, 17 students (one inactive, one without a parent number), 3 holidays,
6 school days of attendance **ending yesterday (today is left pending)**, simulated notifications in every status, and one fully audited admin correction.

## Integrity check
`npm run db:check` (backend) runs 15 read-only queries that look for data the application never produces (attendance in the wrong class or on a holiday, status that disagrees with the audit trail, notifications that contradict attendance, non-bcrypt password hashes, active sessions of deactivated users, duplicate roll numbers ...). Exit code 0 = clean, 1 = findings, 2 = could not run. It never changes data.
