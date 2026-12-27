# API_DOCUMENTATION.md - School Attendance Management System

Base URL (development): `http://localhost:5000/api` · JSON in, JSON out · authentication: `Authorization: Bearer <token>`.
Status: **final (Phase 7)**. Admin paths below are relative to `/api/admin`, teacher paths to `/api/teacher`. Every endpoint below is covered by automated tests that were executed against real PostgreSQL (see PROJECT_HANDOFF.md §5). The WhatsApp Cloud provider was verified **only against mocked HTTP**; nothing here has contacted WhatsApp.

## 1. Conventions

**Errors** always have this shape (the `error` string is kept for compatibility with the existing frontend):
```json
{ "error": "Human readable message", "code": "MACHINE_CODE", "details": { }, "requestId": "only on 500" }
```
`details` is present when useful (e.g. `{"fields":{"name":"is required"}}`). Internal errors (500) never reveal SQL, stack traces or file paths.

| HTTP | Meaning |
|---|---|
| 400 | Validation / business rule (`VALIDATION_ERROR`, `INVALID_JSON`, `INVALID_STATUS`, `DUPLICATE_STUDENT`, `INCOMPLETE_ROSTER`, `STUDENT_NOT_IN_CLASS`, `STUDENT_INACTIVE`, `FUTURE_DATE`, `EMPTY_CLASS`, `WEAK_PASSWORD`, `WRONG_PASSWORD`, `INVALID_INPUT`, `SAME_PASSWORD`, `TEACHER_NOT_FOUND`, `TEACHER_INACTIVE`, `CLASS_NOT_FOUND`) |
| 401 | Missing / invalid / expired token (`INVALID_TOKEN`), ended session (`SESSION_ENDED`: logout, password reset, deactivation), deactivated account, bad credentials (`INVALID_CREDENTIALS`) |
| 403 | Wrong role, class not assigned (`CLASS_NOT_ASSIGNED`), past date for teacher (`PAST_DATE_LOCKED`), password change required (`PASSWORD_CHANGE_REQUIRED`) |
| 404 | Unknown route or id (ids that are not positive integers are also 404) |
| 409 | Conflicts: `ALREADY_SUBMITTED`, `HOLIDAY`, `CLASS_INACTIVE`, `CLASS_EXISTS`, `CLASS_IN_USE`, `HOLIDAY_EXISTS`, `ROLL_NUMBER_TAKEN`, `USERNAME_TAKEN`, `NO_CHANGE`, `NOT_RETRYABLE`, `IN_PROGRESS`, `CONCURRENT_SUBMISSION` |
| 413 / 415 | Body larger than 100 kB / unsupported encoding |
| 429 | Too many failed logins (`TOO_MANY_ATTEMPTS`) or too many requests (`RATE_LIMITED`); `Retry-After` header set |

**Dates** are `YYYY-MM-DD` strings in the **school timezone** (`SCHOOL_TIMEZONE`, default `Asia/Kolkata`). "Today" is never the UTC date.
**Phone numbers** are normalised to E.164 (`+919876543210`). A 10-digit number gets `DEFAULT_COUNTRY_CODE` (default `+91`).
**Pagination**: `?page=1&pageSize=25` → `{ "pagination": { "page", "pageSize", "total", "totalPages" } }`. `pageSize` over the limit → 400.
**Search** terms are escaped (`%`, `_` are literal). All SQL is parameterised.
**Caching**: every `/api` response is `Cache-Control: no-store`. Security headers via helmet (the CSP has no `upgrade-insecure-requests`, so plain-http school networks work; add it at an HTTPS proxy).
**CORS**: a browser request is accepted when its `Origin` is in `CLIENT_ORIGIN` (the `localhost`/`127.0.0.1` twin is added automatically) **or** is the address that serves the API itself (same-origin, also via `X-Forwarded-Host` from a trusted proxy). Requests without `Origin` (curl, servers) pass. Everything else gets 403 `CORS_BLOCKED`.
**Proxies**: `TRUST_PROXY` (default `loopback`) lets the login rate limiter use the client IP from `X-Forwarded-For` when the request comes from a trusted proxy; with `false` the header is ignored.
**Web app**: when `frontend/dist` (or `FRONTEND_DIST`) exists, every non-`/api` GET returns the app (`index.html`; hashed `assets/` are cached for a year, everything else `no-cache`). Unknown `/api/*` paths always return JSON 404.
**Server time**: the web app reads `serverTime`/`schoolDate` from `/api/health` and uses the server clock (not the PC clock) to decide "today".

## 2. Health and auth

| Method & path | Auth | Description |
|---|---|---|
| `GET /api/health` | none | `{status:"ok", database:"connected", notifications:"simulated", serverTime:"<ISO instant>", timezone:"Asia/Kolkata", schoolDate:"YYYY-MM-DD"}` (503 `{status:"error", database:"disconnected"}` when the database is down) |
| `POST /api/auth/login` | none | Body `{username, password}` (username case-insensitive). → `{token, expiresAt, user:{id,userId,username,role,fullName,mustChangePassword,warnings}}`. `warnings` contains `"DEFAULT_DEMO_PASSWORD"` while a demo account still uses the published password `School@123` (the web app shows a banner). Same 401 message for unknown user, wrong password and deactivated account. Rate limit: failures counted per IP+username (`LOGIN_RATE_MAX_ATTEMPTS`, default 10 / `API_RATE_LIMIT_PER_MINUTE`, `DB_SSL`, `DB_POOL_MAX`, `LOGIN_RATE_WINDOW_MINUTES`, 15) and per IP (`LOGIN_RATE_MAX_PER_IP`, 50); blocked → 429 even with the right password. |
| `POST /api/auth/logout` | any | Ends the **current** session on the server (token is dead immediately). `{message}`. Also allowed while a password change is pending. |
| `POST /api/auth/logout-all` | any | Ends **all** sessions of the user (every device). `{message, sessionsEnded}`. |
| `GET /api/auth/me` | any | `{user:{..., profile}}` |
| `POST /api/auth/change-password` | any | `{currentPassword, newPassword}`. Policy: ≥ 8 chars, ≤ 72 bytes, a letter and a digit, not the username, different from current. Clears `mustChangePassword`. Works while `mustChangePassword` is true. |
| `GET /api/holidays/check?date=` | any | `{date, isHoliday, holiday}` |

Tokens are HS256 JWTs and each one is tied to a row in `user_sessions` (claim `sid`). **A token is only valid while its session is live**: logout, logout-all, a password change (all *other* sessions), an admin password reset and deactivating a teacher end sessions; afterwards the API answers 401 `SESSION_ENDED`. Tokens without a valid `sid` are rejected (401 `INVALID_TOKEN`). **Every request re-reads the user (and teacher) status from the database**, so deactivating an account takes effect immediately. A user with `must_change_password` can only call auth routes until the password is changed (403 `PASSWORD_CHANGE_REQUIRED`).

## 3. Teacher API (role TEACHER)

| Method & path | Description |
|---|---|
| `GET /api/teacher/dashboard?date=` | `{date, today, teacher:{name}, isHoliday, holiday, classes:[{class_id,standard,division,status:PENDING|COMPLETED|HOLIDAY,completed,total,present,absent}], stats:{assigned_classes,completed,pending,total_students,present,absent,attendance_percentage}, upcomingHolidays}` |
| `GET /api/teacher/classes` | Legacy shape: `{classes:[{class_id,standard,division,total_students,completed}]}` |
| `GET /api/teacher/classes/:id/attendance?date=` | Roster, every active student defaults to PRESENT: `{students:[{student_id,name,roll_number,status}], holiday, date, ...}`. If already submitted, shows the saved statuses. 403 if the class is not assigned to this teacher. |
| `POST /api/teacher/classes/:id/attendance` | Body `{date, attendance:[{studentId, status:"PRESENT"|"ABSENT"}]}` → **201** `{message, present, absent, notifications:{queued, sent, failed, mode}}` |
| `GET /api/teacher/classes/:id/history?from=&to=&page=` | `{history:[{attendance_date,present,absent,...}], pagination}` |

**Submission rules (all enforced server-side, in one transaction):** date must be today (future → 400 `FUTURE_DATE`, past → 403 `PAST_DATE_LOCKED`); not a holiday (409 `HOLIDAY`); class assigned to the caller, ACTIVE and having active students; the list must contain **every active student exactly once** (400 `INCOMPLETE_ROSTER` / `DUPLICATE_STUDENT` / `STUDENT_NOT_IN_CLASS`); status must be exactly PRESENT or ABSENT (`INVALID_STATUS`); one submission per class and date (409 `ALREADY_SUBMITTED`, enforced by a database unique key, so 10 simultaneous requests produce exactly one success). Notifications are created inside the same transaction and sent **after commit**; a provider outage never loses attendance.

## 4. Admin API (role ADMIN)

### Dashboard
`GET /api/admin/dashboard?date=` → `{date, today, isToday, isHoliday, holiday, totals:{total_students,total_teachers,total_classes,present,absent,marked_students,attendance_percentage}, classes:[{..., status}], pendingClasses, completedClasses, recentActivity, recentNotifications, trend (up to 7 recorded days), notificationMode}`. All numbers are computed from the database.

### Classes
`GET /classes?search=&status=&teacherId=` · `POST /classes {standard, division, academicYear?, room?, assignedTeacherId?}` · `GET/PUT /classes/:id` · `DELETE /classes/:id` (only when it has no students and no attendance, otherwise 409 `CLASS_IN_USE` - deactivate instead with `status:"INACTIVE"`) · `GET /classes/:id/history`.
`academicYear` defaults to the current school year (e.g. `2026-2027`); it must span consecutive years. Division is upper-cased. Duplicate standard+division → 409 `CLASS_EXISTS`.

### Attendance correction (override)
* `GET /classes/:id/attendance?date=` → roster with recorded status (`PENDING` when nothing recorded), `corrected` flags, `session`, and the list of `changes` for that date.
* `POST /classes/:id/attendance` body `{date, attendance:[{studentId,status}], reason?}` → `{message, date, present, absent, changed, created, overridden, unchanged, notifications:{created, revived, cancelled, alreadySentCannotRecall, sent, failed, mode}}`.
  * Any past or current date, never a future date (400) or a holiday (409).
  * If nobody submitted the class/date yet, the admin must supply the whole active roster (same rule as teachers). Otherwise only the students listed are changed; the others are untouched.
  * Every change writes an append-only row to `attendance_audit_log` (old status, new status, reason - `"No reason provided"` if omitted -, who, when) and sets `correction_flag`. The session becomes `OVERRIDDEN`.
  * ABSENT→PRESENT cancels the parent notification if it has not been sent (`CANCELLED`); if it was already sent it cannot be recalled and is reported in `alreadySentCannotRecall`. PRESENT→ABSENT creates one notification, or revives the cancelled one - never a duplicate.
  * A deactivated student without a record for that date → 400 `STUDENT_INACTIVE`; a deactivated student who already has a record can still be corrected.

### Students
`GET /students?search=&classId=&status=&page=&pageSize=` → `{students, pagination}` · `POST /students {name, classId, rollNumber?, parentName?, parentWhatsappNumber?, guardianPhone?}` (roll number auto-assigned when omitted) · `GET/PUT /students/:id` · `PATCH /students/:id/deactivate|activate` (students are never hard-deleted; history is kept; roll number is freed while inactive, reactivation may fail with `ROLL_NUMBER_TAKEN`) · `GET /students/:id/attendance?from=&to=` → `{attendance, pagination}`.

### Teachers
`GET /teachers?search=&status=` · `POST /teachers {username, password, name, mobileNumber?, classIds?}` (creates login + profile in one transaction, `must_change_password = true`) · `GET/PUT /teachers/:id` · `PATCH /teachers/:id/deactivate|activate` (deactivating warns if classes are still assigned) · `POST /teachers/:id/reset-password {newPassword}` (forces a change at next login). Password hashes are never returned.

### Holidays
`GET /holidays?upcoming=true&from=&to=` · `POST /holidays {date, name}` → `{holiday, warnings}` · `PUT /holidays/:id` · `DELETE /holidays/:id`. `warnings` contains `ATTENDANCE_EXISTS` when attendance already exists on that date (it is kept). One holiday per date (409 `HOLIDAY_EXISTS`).

### Notifications
* `GET /notifications?search=&status=QUEUED|SENT|FAILED|CANCELLED&from=&to=&classId=&studentId=&page=&pageSize=` → `{notifications, pagination, statusCounts, mode:{provider, simulated, label}}`. Legacy `{notifications}` key preserved.
* `GET /notifications/:id`
* `POST /notifications/:id/retry` → `{outcome:"sent"|"failed"|"cancelled", notification, mode}`. Only `FAILED` can be retried (409 `NOT_RETRYABLE`). Concurrent retries send the message once (row lock; the others get 409 `IN_PROGRESS`).
* Lifecycle: `QUEUED → SENT | FAILED`, `FAILED → (retry) → SENT | FAILED`, `QUEUED|FAILED → CANCELLED` when the absence is corrected, `CANCELLED → QUEUED` when re-marked absent. A missing or invalid parent number gives `FAILED` with reason `Parent WhatsApp number is missing|invalid` and no provider call.

### Audit
`GET /attendance-audit?classId=&studentId=&from=&to=` and `GET /audit-log?entityType=` (class/student/teacher/holiday/user management actions). Both paginated and read-only; the tables are append-only in the database.

## 5. Notification providers

`NOTIFICATION_PROVIDER=simulated` (default): **never contacts WhatsApp**; messages get ids like `SIM-1A2B3C4D`; the API and dashboard label the mode `SIMULATED`. `SIMULATED_FAILURE_RATE` (0-1) makes some sends fail on purpose to exercise retry.
`NOTIFICATION_PROVIDER=whatsapp_cloud`: needs `WHATSAPP_ACCESS_TOKEN` and `WHATSAPP_PHONE_NUMBER_ID` (server refuses to start without them). With `WHATSAPP_TEMPLATE_NAME` it sends an approved template with 3 body variables `{{1}}` student, `{{2}}` class (`4-B`), `{{3}}` date (`21 Nov 2026`); without it, free text (only deliverable inside the 24-hour window). Not verified against the real Meta API.
Default text: `Dear Parent, your child <name>, Class <std>-<div>, has been marked absent on <d Mon yyyy>. Please contact the school if required. Regards, <SCHOOL_NAME>.`

## 5b. Flood protection
Every `/api` request is counted per client IP (`API_RATE_LIMIT_PER_MINUTE`, default 1200, 0 = off). Over the limit: 429 `{code:"RATE_LIMITED"}` with `Retry-After`; headers `RateLimit-Limit` / `RateLimit-Remaining` are sent. Failed logins have their own stricter limiter (429 `TOO_MANY_ATTEMPTS`). Malformed input never produces a 500: NUL bytes and invalid characters are 400 `INVALID_INPUT`.

## 6. Environment variables used by the API
`DATABASE_URL`, `JWT_SECRET` (≥ 32 chars, not a placeholder), `JWT_EXPIRES_IN` (8h), `PORT` (5000), `CLIENT_ORIGIN`, `SCHOOL_TIMEZONE`, `SCHOOL_NAME`, `BCRYPT_ROUNDS`, `DEFAULT_COUNTRY_CODE`, `LOGIN_RATE_WINDOW_MINUTES`, `LOGIN_RATE_MAX_ATTEMPTS`, `LOGIN_RATE_MAX_PER_IP`, `NOTIFICATION_PROVIDER`, `SIMULATED_FAILURE_RATE`, `WHATSAPP_*`. See `backend/.env.example`.

## 7. Differences from the Phase 3 plan
* Error body is `{error:"message", code, details}` instead of `{error:{code,message,details}}` so the current frontend (which reads `error` as a string) keeps working. Phase 4 may switch the frontend to read `code`.
* The override `reason` is **optional in the API** (default text "No reason provided" is recorded) but **mandatory in the web app** (approved in Phase 3/4). To enforce it server-side too, change one line in `adminController.saveAttendance`.
* Phases 5-6 added: relative `/api` with same-origin CORS, server clock in `/health`, server-side sessions (`/auth/logout`, `/auth/logout-all`), the API flood limiter and stricter input handling (see sections 2 and 5b).
