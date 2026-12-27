# PROJECT_HANDOFF.md - School Attendance Management System

_Last updated: 2026-11-23 · **ALL 7 PHASES COMPLETE** · Final package: `school-attendance-system-FINAL.zip` · Next: your local testing; report findings_

## 0. How to resume
**Development is complete (Phases 1-7).** The deliverable is `school-attendance-system-FINAL.zip` (built from the Phase 6 ZIP `school-attendance-system-phase6.zip` plus the Phase 7 changes in section 6e). To continue in a new chat: upload `school-attendance-system-FINAL.zip` + this file and describe what you found while testing (error text from `.bat` scripts, `npm run build`, `npm audit`, anything that looks wrong). Earlier ZIPs (phase2-phase6) are historical; do not start from them.
Start-up for you: unzip, open Command Prompt in the folder, run `setup.bat`, then `start.bat`; see `README.md` and `TESTING_GUIDE.md`.
**Package installs (npm) are blocked in the author's sandbox**, so `vite build`, `npm ci` and `npm audit` were never run there (see section 6e "NOT verified").

## 0b. The seven phases at a glance
| Phase | Scope | Result | Details |
|---|---|---|---|
| 1 | Audit of the original MVP, bug list, plan | Bugs B1-B15 identified | section 2 |
| 2 | Database: versioned migrations, seed, Docker Compose, Windows scripts, secrets removed | Complete; scripts/Docker never executed | section 3 |
| 3 | Backend rewrite: validation, roles, attendance rules, audit, notifications (simulated), tests | Complete | sections 4-6 |
| 4 | Full React frontend (admin + teacher), B12 fixes | Complete | section 6b |
| 5 | Integration: relative `/api`, CORS, server clock, single-origin serving, Dockerfile, production script | Complete | section 6c |
| 6 | Security and hardening: server-side sessions/logout, rate limit, fuzz/authorization tests, accessibility fixes, integrity checker, load test | Complete | section 6d |
| 7 | Final documentation, M.A.Q. credit, quality review, FINAL package | Complete | section 6e |

## 1. Approved decisions
JavaScript (ESM) front and back · timezone Asia/Kolkata · admin creates teacher accounts, teachers change own password · teachers submit only for the current school date, admins can correct past dates · configurable WhatsApp template (`SCHOOL_NAME`). Late/Excused deferred. No new backend runtime deps (in-house validation + rate limiter; `node:test`).

## 2. Bug list and status (B1-B11 are the Phase 1 backend bugs)

| # | Bug | Status after Phase 3 | Verified by (executed tests) |
|---|---|---|---|
| B1 | Partial roster accepted, class marked COMPLETED | **Fixed** - every active student exactly once, else 400 `INCOMPLETE_ROSTER`; nothing saved | api.attendance "B1 partial roster..." |
| B2 | Admin ABSENT->PRESENT left notification QUEUED | **Fixed** - cancelled (or reported as already sent); PRESENT->ABSENT creates/revives, never duplicates | api.admin "B2/B9 override ... one notification", "already-sent ..." |
| B3 | No audit trail for overrides | **Fixed** - every override writes `attendance_audit_log` (old/new/reason/who); tables append-only | api.admin "admin override ... (B3)", "B3 ... append-only" |
| B4 | Future/arbitrary dates accepted | **Fixed** - future 400, teacher past 403, holiday 409 | api.attendance "B4 ...", api.admin future/holiday |
| B5/B6 | DB errors leaked; no validation; malformed JSON gave HTML stack trace | **Fixed** - central error handler, in-house validators, clean JSON errors | api.auth "B5/B6 ...", api.attendance "B6 invalid payloads" |
| B7 | Deactivated user's token still worked | **Fixed** - every request re-reads user/teacher status | api.auth "B7 ...", api.admin "deactivated teacher's token" |
| B8 | No login rate limiting | **Fixed** - per IP+username and per IP, 429 + Retry-After | api.auth "B8 ..." |
| B9 | Notification lifecycle / provider / missing number | **Fixed** - QUEUED/SENT/FAILED/CANCELLED, provider adapters, missing/invalid number -> FAILED with reason, retry, concurrent retry sends once | api.attendance (missing number, outage+retry), api.notifications |
| B10 | UTC date used for "today" | **Fixed** (backend `schoolToday`; frontend `lib/dates.js` uses Intl Asia/Kolkata) | api.attendance "B10 ..." |
| B11 | Admin override ignored student status | **Fixed** - inactive student without a record -> 400 `STUDENT_INACTIVE` | api.admin "B11 ..." |
| B12 | Frontend logic bugs (route param, `s.saved`, no 401 handling, prefilled login, hard-coded greeting, UTC dates) | **Fixed** (Phase 4) | frontend E2E: login empty, teacher submit + reload shows saved statuses, 401 -> login notice, personalised greeting; unit tests for Asia/Kolkata dates |
| B13-B15 | Secrets in ZIP, DB checks, no Docker/scripts/docs | Fixed in Phase 2 (API doc in Phase 3; Testing/Structure docs in Phase 7) | Phase 2 suite |

## 3. Phase 2 - what was done
1. **Project tree** created at `school-attendance-system/` (frontend unchanged apart from `.env.example`; old backend routes untouched except config import).
2. **Docker Compose**: `postgres:17`, container `school-postgres`, named volume `school_postgres_data` (persistent), healthcheck, port bound to 127.0.0.1, credentials from the master prompt via overridable defaults.
3. **Environment files**: `backend/.env.example`, `frontend/.env.example`, root `.env.example` (Docker overrides). No real secrets anywhere; `.gitignore` excludes `.env`.
4. **Config**: `src/config/env.js` (central validated config incl. WhatsApp provider variables), `src/config/pgTypes.js` (DATE as string), `scripts/init-env.js` (creates `.env`, generates strong `JWT_SECRET`, never touches other values).
5. **Migrations** + runner (`database/migrate.js`: up / status / reset with `--confirm=<db>`, checksums, advisory lock, per-file transaction). 001 = original schema; 002 = integrity/audit/notification upgrade with pre-flight abort checks (see DATABASE_DOCUMENTATION.md).
6. **Seed** (`database/seed/seed.js`): idempotent, non-destructive, demo-flagged data (3 teachers/classes, 17 students, holidays, 6 days of history ending yesterday, notifications in all statuses, one audited correction). Today is left pending so teachers can submit.
7. **Utilities for Phase 3**: `src/utils/dates.js`, `src/utils/messages.js` (PDF message template).
8. **Windows scripts**: `setup.bat`, `start.bat`, `stop.bat`, `scripts/db-up.bat`. They adopt an existing `school-postgres` container (your current data), never delete containers/volumes/data, `stop.bat` uses `docker stop` and only kills `node.exe` on ports 5000/5173.
9. Docs: `README.md` (Windows CMD guide), `DATABASE_DOCUMENTATION.md`, original PDF copied to `docs/`.

### Design changes vs. the Phase 1 plan
- Kept existing column names `attendance_sessions.marked_by_user_id` / `submitted_at` (plan said `submitted_by`); added `last_modified_by_user_id`.
- `dedup_key` is filled by a DB trigger (callers cannot set it) - this also keeps the old notification code working until Phase 3 rewrites it.
- Added holiday-guard trigger and append-only audit triggers (not in the Phase 1 plan).
- Added `is_demo` flags and `users.must_change_password`.

## 4. Phase 3 - what was done
Backend rewritten into `config / controllers / middleware / routes / services / validators / utils`; old route/service files overwritten; Phase 2 files (migrations, seed, Docker, `.bat` scripts, DATABASE_DOCUMENTATION.md) **untouched** (only `src/config/env.js` got three new settings, `.env.example` two lines).
* **App**: `createApp({pool, config, clock, provider, log})` (dependency-injected, so tests use a fixed clock and a fake provider), helmet, CORS allow-list, 100 kB JSON limit, `no-store`, `/api/health`, request ids, central error handler.
* **Auth**: login (rate limited, no user enumeration, constant-time-ish), `/me`, change password (policy), deactivated users blocked immediately, `must_change_password` gate.
* **Teacher**: dashboard, classes (legacy shape kept), roster (default PRESENT), submit (one transaction, all rules in API_DOCUMENTATION.md §3), history.
* **Admin**: dashboard (real DB numbers), classes CRUD (safe delete), students CRUD/search/filter/paginate/deactivate/history, teachers (create account, update, deactivate, reset password), holidays CRUD (+warnings), attendance override with audit + notification side effects, notifications list/filters/retry, attendance audit + audit log.
* **Notifications**: provider adapter (`simulated` default and clearly labelled, `whatsapp_cloud` env-driven), records created inside the attendance transaction, sending after commit with `FOR UPDATE SKIP LOCKED`.
* **Docs**: `API_DOCUMENTATION.md` (new).

### Deviations from the Phase 3 plan (please confirm)
1. **Error body** is `{error:"message", code, details}` instead of `{error:{code,message,details}}`, because the current frontend reads `error` as a string. Phase 4 can adopt `code`.
2. **Override `reason` is optional** (default "No reason provided" is recorded) rather than mandatory, so the current override screen keeps working. Phase 4 should make it required in the UI; enforcing it server-side is a one-line change.

## 5. Files created / changed (Phase 3)
```
backend/src/app.js  server.js  config/env.js(changed)
backend/src/controllers/authController.js teacherController.js adminController.js
backend/src/routes/auth.js teacher.js admin.js common.js
backend/src/middleware/auth.js errorHandler.js rateLimiter.js
backend/src/services/attendanceService.js classService.js studentService.js teacherService.js holidayService.js
                      dashboardService.js reportService.js auditService.js notificationService.js
backend/src/services/notifications/providers/simulated.js whatsappCloud.js index.js
backend/src/validators/rules.js schemas.js   backend/src/utils/errors.js phone.js passwords.js pagination.js
backend/tests/helpers/apiHarness.js  api.auth.test.js  api.attendance.test.js  api.admin.test.js  api.notifications.test.js
backend/.env.example (2 lines)   API_DOCUMENTATION.md   PROJECT_HANDOFF.md
Frontend: unchanged in Phase 3.
```
(Phase 2 file list: see git-less history above - unchanged: Docker Compose, `.env` examples, `.bat` scripts, migrations 001/002, seed, migrate.js, init-env.js, utils/dates.js, utils/messages.js, tests for them, DATABASE_DOCUMENTATION.md, README.md.)

## 6. Tests executed - results (PostgreSQL 16 native in the Claude sandbox)
`npm test` in `backend` (`node --test --test-concurrency=1`): **126 tests, 126 pass, 0 fail**, run twice in a row after the final edit.

| Suite | Tests | Result |
|---|---|---|
| Phase 2: migrations, seed, utils, scripts (static) | 62 | pass |
| api.auth (login, 401/403, tokens, rate limit, deactivation, error handling, CORS/headers, password change) | 13 | pass |
| api.attendance (teacher workflow, B1, B4, B6, B10, holiday, duplicates, 10-way concurrency, missing number, outage+retry, inactive/empty class, history, demo teacher1) | 18 | pass |
| api.admin (permissions, override+audit, past dates, notification effects, dashboard, classes/students/teachers/holidays CRUD, audit log, B11) | 19 | pass |
| api.notifications (list/filters/pagination, retry, concurrent retry, dedup, invalid number, adapters with **mocked** HTTP, token not leaked) | 14 | pass |

Bugs found *by these tests* and fixed during Phase 3: student deactivate returned 500 (SQL parameter type inference) - fixed; bad class id on submit returned 400 instead of 404 (body validated before id) - fixed.
Also executed manually: the real `src/server.js` booted against the migrated + seeded database; `/api/health`, `teacher1` login, `/api/teacher/classes` (legacy fields present) and malformed JSON -> clean 400 all behaved.

### NOT verified (be aware)
- **`setup.bat`, `start.bat`, `stop.bat`, `db-up.bat` were never executed** (no Windows). Static checks only.
- **`docker-compose.yml` never executed** (no Docker). Tests ran on native PostgreSQL 16; you run Docker `postgres:17`.
- **WhatsApp Cloud adapter never called the real Meta API** - verified only with mocked `fetch`. Default mode is simulation and it never contacts WhatsApp.
- **`npm run build` (Vite), `npm run dev` and the Vite proxy itself were NOT run** (the proxy configuration is standard but unexecuted; the single-origin production layout, which needs no proxy, was tested): npm is blocked here and the frontend `node_modules` in the sandbox is the original Windows install (no Linux rollup/esbuild binaries). Replaced by the esbuild + Tailwind sandbox build and Playwright tests above. Please run `npm install` then `npm run build` in `frontend` on your PC. Browser tests ran in Chromium only (no Firefox/Safari/Edge, no real phone).
- (Phase 3 note, superseded:) Frontend never built or run (npm blocked). Compatibility with the existing frontend is by design (legacy response shapes kept), **not tested end-to-end**; Phase 4/5 will do that.
- No load/performance testing beyond the 10-way concurrency test.

### Packaging verification (final Phase 3 status)
- Phase 2 deliverables compared with `school-attendance-system-phase2.zip`: migrations, seed, Docker Compose, `.bat` scripts, DATABASE_DOCUMENTATION.md, README.md, `.env.example` (root, frontend), Phase 2 tests, utils and the entire frontend are **byte-identical**. Only these Phase 2 files differ, all intentionally: `backend/src/config/env.js` and `backend/.env.example` (additive: `DEFAULT_COUNTRY_CODE`, `LOGIN_RATE_MAX_PER_IP`, whatsapp_cloud credential check) and the rewritten old-backend files (`server.js`, `middleware/auth.js`, `routes/{admin,auth,teacher}.js`, `services/notificationService.js`) plus `PROJECT_HANDOFF.md`.
- No `.env` existed in the project; no real secrets are shipped (`.env.example` files only; the only password-like value is the documented local Docker default from the master prompt). The sandbox-only `backend/node_modules` symlink was removed (link only; its target was left intact). No `node_modules`, logs or temp files in the ZIP. **The ZIP was extracted into a clean folder and `npm test` re-run there: 126/126 pass** (backend `node_modules` linked from the sandbox copy of the original install, since npm is blocked).

## 6b. Phase 4 - Frontend (React 18 + Vite + Tailwind), what was done
Old minified frontend replaced by a readable, structured app (about 2,400 lines in 34 files; see `FRONTEND_DOCUMENTATION.md`). Decisions you approved: error format unchanged (`error` string + `code`); **override reason is mandatory in the UI** (backend default text kept). No new dependencies were added (`package.json` only gained scripts and `engines`); `package-lock.json` is unchanged.
* **Admin**: dashboard, classes, class detail (attendance for any date, correction with mandatory reason, history, students), students + student detail, teachers (create, edit, deactivate, reset password), holidays, notifications (filters, details, retry), audit trail.
* **Teacher**: dashboard, class list, take attendance (default present, confirm dialog, summary, read-only after submit), history.
* **Cross-cutting**: login/forced password change, role guards, 401 handling, loading/error/empty states, toasts, form validation with server field errors, responsive layout, **permanent "WhatsApp: SIMULATED" badge** and notices, all dates in Asia/Kolkata.
* Phase 2/3 files were not changed except `README.md` (frontend commands) and new docs. `vite.config.js` and `index.html` were reformatted (fixed port 5173).

### Phase 4 tests executed (this sandbox)
| Suite | Result |
|---|---|
| Backend `npm test` (re-run to prove nothing regressed) | **126 / 126 pass** |
| Frontend `npm test` (unit: dates/timezone, validators, error mapping) | **18 / 18 pass** |
| Frontend `npm run test:e2e`: real Chromium + real backend + throw-away PostgreSQL (login, guards, teacher submit/lock, admin dashboard, override with mandatory reason + audit, create teacher/class/students + forced password change + submit, notification retry, holiday blocking, expired + deactivated session, all admin screens at 390 px without horizontal overflow, no console errors) | **12 / 12 pass** (6 consecutive runs after fixing a test race) |
| Sandbox build (esbuild + Tailwind CLI compile the same sources) | pass (bundle about 360 kB minified) |
The finished ZIP was extracted into a clean folder and all three suites re-run there (126 + 18 + 12 pass; `node_modules` of the original install linked in temporarily, then unlinked). Sandbox-only `node_modules` symlinks and any `.env` were removed from the project before zipping (links only; targets untouched).
Screenshots of dashboard, class detail, notifications and the mobile attendance screen were reviewed visually.

## 6c. Phase 5 - Integration (this phase)
Goal: make frontend, backend, scripts and deployment work together without surprises. Method: audit every seam, write tests that exercise the seam, fix what they (or code review) found. Backend/frontend modules were **not rewritten**; changes are small and targeted. No new npm dependencies.

### Integration defects found and fixed
| # | Defect | Fix | Verified by |
|---|---|---|---|
| I1 | Dev setup depended on CORS and the absolute URL `http://localhost:5000/api`: opening the app as `127.0.0.1:5173` or from another PC (Vite runs with `--host 0.0.0.0`) failed with CORS errors | Frontend default API URL is now the relative `/api`; Vite dev/preview server proxies `/api` to the backend (`vite.config.js`, `VITE_PROXY_TARGET`); `frontend/.env.example` updated. Backend: `localhost`/`127.0.0.1` twins are allowed, and the address that serves the API (Origin = Host, or `X-Forwarded-Host` from a trusted proxy) is always allowed (browsers send Origin on same-origin POSTs, which the old allow-list rejected for LAN addresses) | api.integration (CORS tests), e2e single-origin run with an empty CORS list |
| I2 | Through a proxy every user looked like the same IP, so the per-IP login limit would lock out the whole school (and the limiter could be evaded by spoofing) | `trust proxy` (default `loopback`, configurable `TRUST_PROXY`); limiter now sees `X-Forwarded-For` only from trusted proxies | api.integration (2 tests: per-client limiting behind proxy; spoofed header ignored without trust) |
| I3 | Web app trusted the PC clock/time zone for "today" (header, date pickers, defaults). A wrong PC clock showed the wrong date | `/api/health` now returns `serverTime`, `schoolDate`, `timezone`; frontend measures the offset (`setClockOffset`), re-syncs every 10 min, authenticated screens wait for the first sync; header refreshes every minute; the greeting hour uses school time | unit test (offset), e2e: Los Angeles browser at 11:00 on 22 Nov sees 23 Nov (India) and attendance is stored for 2026-11-23; PC clock 3 days wrong still works (**negative control: the test fails when the sync is removed**); India-midnight rollover |
| I4 | Helmet's default CSP contains `upgrade-insecure-requests`: on a plain-http school network (`http://192.168.x.x:5000`) browsers would try https for scripts and API and the app would not load (localhost is exempt, so earlier tests could not see it) | Directive removed (documented: add it at an HTTPS reverse proxy) | api.integration (CSP assertions), real-process smoke |
| I5 | No single-address production mode, no deployment files | Backend serves `frontend/dist` (SPA fallback, immutable caching for `assets/`, `no-cache` otherwise, JSON 404 for unknown `/api`), `start-production.bat`, `Dockerfile` + `.dockerignore`, `DEPLOYMENT.md` | api.integration (static serving), workflows e2e (served by the API itself, one origin only), deploy.test.js (static), real `node src/server.js` smoke in production mode |
| I6 | Possible API/UI field mismatches | New contract test runs the real `endpoints.js` against the real backend (every endpoint the UI uses, plus the fields the screens read) | contract.test.mjs: **no mismatch found** (6/6) |
Also verified (no defect): authentication/401/403 handling in the UI, forced password change, deactivated user, rate-limit message, backend outage and recovery, `Cache-Control: no-store` on API, deep links/refresh, mobile layout.

### Changes (files)
```
backend: src/app.js (CORS delegate, trust proxy, CSP, health fields, static serving)  src/server.js (static dir)  src/config/env.js (loopback twins, trustProxy, frontendDist)
         .env.example  tests/api.integration.test.js  tests/deploy.test.js  tests/helpers/apiHarness.js (newApp options)
frontend: src/lib/dates.js (clock offset)  src/context/SystemContext.jsx (sync)  src/App.jsx (wait for server)  src/components/Layout.jsx  src/pages/teacher/TeacherDashboard.jsx
          src/services/api.js (relative /api)  vite.config.js  .env.example  package.json (scripts)
          tests/e2e/harness.mjs (single-origin mode, clock, outage)  contract.test.mjs  workflows.test.mjs  e2e.test.mjs (outage test)  tests/unit/dates.test.js
root: start-production.bat  Dockerfile  .dockerignore  DEPLOYMENT.md  README.md  API_DOCUMENTATION.md  FRONTEND_DOCUMENTATION.md  PROJECT_HANDOFF.md
Phase 2/3/4 behaviour is unchanged: migrations, seed, docker-compose.yml, setup/start/stop/db-up .bat, API shapes are untouched.
```

### Phase 5 tests executed (this sandbox; Node 22, PostgreSQL 16, Chromium via Playwright)
| Suite | Result |
|---|---|
| Backend `npm test` (Phase 2 + 3 + new integration 7 + deploy 6) | **139 / 139 pass** |
| Frontend `npm test` (unit) | **19 / 19 pass** |
| `contract.test.mjs` (frontend API layer vs backend) | **6 / 6 pass** |
| `e2e.test.mjs` (Chromium, app on its own port + CORS; incl. outage/recovery) | **13 / 13 pass** |
| `workflows.test.mjs` (production layout; all admin + teacher workflows; clock/time zone) | **13 / 13 pass** |
| Real server process smoke (`NODE_ENV=production node src/server.js` serving a sandbox build): `/`, deep link, health, login, dashboard, bad JSON | pass (manual curl, not in the suite) |
The finished ZIP was extracted into a clean folder and all suites re-run there: backend 139/139, frontend unit 19/19, contract + browser 32/32 (sandbox `node_modules` linked temporarily, then unlinked; no `node_modules`, `.env`, logs or `dist` are in the ZIP).
Final re-run before packaging (2026-11-22, fresh PostgreSQL + Chromium): backend 139/139, frontend unit 19/19, contract 6/6, e2e 13/13 and 13/13 again with `E2E_SINGLE_ORIGIN=1` (same suite against the API-served build, empty CORS list), workflows 13/13.
Workflows covered end to end in the browser: login/logout, forced + voluntary password change, teacher dashboard/take attendance/lock/history/read-only past day, admin dashboard (any date), classes CRUD, class detail (past-date correction with mandatory reason, history, students), students (search, filter, edit, deactivate/activate, detail), teachers (create, edit, reset password, deactivate/activate), holidays (CRUD, duplicate), notifications (search, date filter, details, retry), audit trail (both tabs), simulated badge, 401 handling, rate limiting, outage.

## 6d. Phase 6 - Final testing, security and hardening

### Findings and fixes
| # | Finding | Severity | Fix | Regression test |
|---|---|---|---|---|
| S1 | Tokens were stateless JWTs: logout only deleted the browser copy, a copied token stayed valid up to 8 h; no way to end sessions after a password reset | High | Server-side sessions (`user_sessions`, migration 003, `sid` claim). `POST /auth/logout`, `/auth/logout-all`. Password change ends *other* sessions; admin password reset and teacher deactivation end all sessions. Tokens without a live session -> 401 `SESSION_ENDED`. | `api.security.test.js` (sessions), `security.test.mjs` (browser) |
| S2 | A NUL byte (`%00`) in a search box or login field produced HTTP 500 (PostgreSQL error 22021) | Medium (error leak / log noise, no data exposure) | Error handler maps 22021/22P05 to 400 `INVALID_INPUT` | `api.fuzz.test.js` |
| S3 | No overall request flood guard (only the failed-login limiter) | Medium | Per-IP limiter on all `/api` (`API_RATE_LIMIT_PER_MINUTE`, default 1200, 429 `RATE_LIMITED` + `Retry-After`) | `api.security.test.js` |
| S4 | Hosted `neon.tech` database connections used TLS **without** certificate verification | Medium | Verified TLS by default; `DB_SSL=no-verify` is an explicit opt-out | (config, reviewed; not testable offline) |
| S5 | No start-up validation of `BCRYPT_ROUNDS`, `JWT_EXPIRES_IN`, port, time zone, etc. | Low | `configProblems()` refuses nonsensical values with readable messages (production needs bcrypt rounds >= 10, token life <= 7 d) | `api.security.test.js` |
| S6 | Idle database client errors could crash the process; no server timeouts | Low | `pool.on('error')`, statement/connect/idle timeouts, HTTP header/request timeouts, `uncaughtException`/`unhandledRejection` logging | reviewed (not unit-testable) |
| S7 | Demo accounts keep the published password `School@123` | Medium (deployment) | Login returns `warnings:["DEFAULT_DEMO_PASSWORD"]`; red banner in the app until changed; server logs a warning at production start-up | `api.security.test.js`, `security.test.mjs` |
| S8 | Failed logins were not logged | Low | Logged to the server log (username, ip, request id, never the password). Not written to the DB audit table on purpose (it is append-only; attackers could flood it) | log-hygiene test |
| A1 | Login page had no `<main>` landmark; 404 page had no `<h1>` | Low | fixed | `security.test.mjs` accessibility audit |
| A2 | Low colour contrast (hint text `slate-400` 2.6:1, active nav 4.47:1, tab labels 4.34:1, sidebar section label 4.24:1) | Low-Medium | colours darkened to >= 4.5:1 | audit computes contrast for every visible text node |
| A3 | Dialogs did not trap keyboard focus and did not return focus to the button that opened them | Medium | Focus trap, focus restore, `onClose` via ref (dialog no longer re-initialises on every parent render) | `security.test.mjs` |

Reviewed and found OK (no change needed): SQL is parameterised everywhere (SQL-injection payloads tested on login/search/ids); `jwt.verify` pins `HS256`; unknown-user and wrong-password logins take the same time and give the same message; mass-assignment (role, status, is_demo, ids in bodies) ignored; teachers cannot read or write other classes (403 for foreign and non-existent ids alike); every route is 401 without a live session and 403 for the wrong role (generated from the real route table, so new routes are covered automatically); password hashes, session ids and parent phone numbers (to teachers) never appear in responses; CSP without `unsafe-inline`/`unsafe-eval`, `nosniff`, no `x-powered-by`; request body limit 100 kB; no `dangerouslySetInnerHTML`/`eval`/`innerHTML` in the frontend; WhatsApp stays SIMULATED by default (tested).

### Added / changed files (Phase 6)
Backend: `database/migrations/003_user_sessions.sql`, `src/services/sessionService.js`, `src/middleware/{auth,errorHandler,rateLimiter}.js`, `src/controllers/authController.js`, `src/routes/auth.js`, `src/services/teacherService.js`, `src/app.js`, `src/server.js`, `src/config/{env,db}.js`, `database/integrity.js` (+ `npm run db:check`), `scripts/load-test.mjs` (+ `npm run test:load`), `.env.example`, tests `api.security.test.js`, `api.fuzz.test.js`, `integrity.test.js`, helper `apiHarness.js`.
Frontend: `context/AuthContext.jsx` (server logout, banner state), `services/endpoints.js`, `components/Layout.jsx` (banner, `main` id), `components/ui/index.jsx` (Modal focus handling, EmptyState heading, contrast), `pages/{Login,NotFound}.jsx`, several pages (contrast), `tests/e2e/security.test.mjs`, `tests/e2e/harness.mjs`.
Docs: API_DOCUMENTATION, DEPLOYMENT, DATABASE_DOCUMENTATION, README, this file.

### Phase 6 tests executed (this sandbox: Node 22, PostgreSQL 16, Chromium via Playwright)
* Backend `npm test`: **171 / 171 pass** (139 earlier + sessions, authorization matrix, mass assignment, fuzz/injection, flood guard, config validation, log hygiene, integrity checker).
* Frontend unit: **19 / 19**. Frontend `npm run test:e2e`: **39 / 39** (contract 6, cross-origin e2e 13, single-origin workflows 13, security + accessibility 7). The browser suite is stable in the final state (6 consecutive full runs 39/39, plus the final run below), but earlier in this phase the test "admin resets password -> teacher's open browser is signed out with a message" failed intermittently (3 of ~10 full runs; some of those runs may have overlapped with leftover test processes sharing the fixed ports 5190/5191, which I could not rule out; the first one did not). The cause was not pinned down; the test now prints URL, API responses and page text when the notice is missing, so if it recurs the output explains it. Treat it as a possible flake, and do not run two browser suites at the same time.
* Load test (`npm run test:load`, 1,067 students, 45,248 attendance rows, 50 concurrent requests): 30 classes submitted simultaneously in ~0.43 s (p95 424 ms per submission, incl. notification queueing); 396 mixed requests at ~360 req/s with every endpoint's p95 <= 410 ms; 40 concurrent logins p95 134 ms; 0 failed requests; integrity check clean afterwards; hot queries use indexes (< 0.05 ms). These are sandbox numbers on one machine, not a capacity guarantee.
* Accessibility audit (automated, 16 screens x desktop and 390 px phone): no missing names/labels/landmarks/headings, no duplicate ids, no horizontal scroll, text contrast >= WCAG AA (4.5:1 / 3:1 large) - except the dark login gradient, which the script cannot measure (checked by hand: >= 10:1). Keyboard: login by keyboard only; dialogs trap focus, close on Escape, restore focus.

### NOT verified in Phase 6 (be aware)
* **`npm audit` / dependency vulnerabilities could not be run** (registry unreachable). Lockfile versions were listed (express 4.22.3, jsonwebtoken 9.0.3, pg 8.23.1, helmet 8.3.0, axios 1.21.1, react-router 7.18.6, vite 6.4.6, ...) but not checked against advisory databases. Run `npm audit` in `backend` and `frontend`.
* Real `vite build`, `setup.bat`, `start*.bat`, Docker image/compose were not executed (same as Phase 5).
* No screen-reader testing, no browsers other than Chromium, no real devices; WCAG conformance is only partly covered by automation (no manual audit).
* Behaviour with several server instances (rate-limit counters are in memory per process; sessions are in the database so they work across instances).
* Real WhatsApp Cloud API: never called (simulated only).
* Penetration testing by a human; TLS/HTTPS termination (reverse proxy) is the deployer's responsibility.

### Accepted risks / limitations (documented, not changed)
* Token in `localStorage` (readable by any script that runs in the page; mitigated by the strict CSP and no raw-HTML rendering). httpOnly cookies would need CSRF protection and a larger change.
* No per-username lockout (an attacker could lock out real users); per-IP+username and per-IP limiters are used instead. Behind a proxy set `TRUST_PROXY` correctly or all users share one IP.
* In the Docker setup the app connects as the database superuser; create a least-privilege role for real deployments.
* An admin can still correct any past date (by design); every correction is in the append-only audit trail with a reason.

## 6e. Phase 7 - Final documentation, branding, packaging

### What changed
* **M.A.Q. credit:** new `frontend/src/components/Credit.jsx` ("Created by M.A.Q." -> https://www.linkedin.com/in/ammaarquadri/, `target="_blank" rel="noopener noreferrer"`, small muted text, centred, readable on phones). Rendered by the shared `Layout.jsx` footer (every admin/teacher page, change-password, 404) and by `Login.jsx` (light-on-dark variant). Layout became a flex column so the footer sits at the bottom on short pages. Tested in `branding.test.mjs` (16 screens x desktop/phone: exactly one credit, correct URL, new tab, noopener/noreferrer, no horizontal overflow; click opens a new tab without opener access).
* **Documentation:** new `TESTING_GUIDE.md` (Windows commands, verified/unverified table, manual acceptance checklist, troubleshooting) and `PROJECT_STRUCTURE.md`; `README.md` rewritten (status, what it does, where to look, settings, before real use; the stale "Phase 2 of 7" status removed); `DEPLOYMENT.md` extended (verification status, backup/restore/upgrade, HTTPS reverse proxy, enabling real WhatsApp, health/logs, what not to use in production); `API_DOCUMENTATION.md` (status, error codes `SESSION_ENDED`/`RATE_LIMITED`/`INVALID_INPUT`, deviations updated); `DATABASE_DOCUMENTATION.md` (migration 003); `FRONTEND_DOCUMENTATION.md` (test counts, Phase 6-7 additions). API docs were cross-checked against the live route table (every route is documented; admin/teacher paths are listed relative to their prefix).
* **Quality review:** searched for TODO/FIXME/lorem/placeholder text (none outside tests and the intentional placeholder-detection code); referenced files in the docs exist; no `.env`, logs, `dist` or `node_modules` in the package. The on-screen product name is "Attendly" everywhere (documented in README).

### Final test results (2026-11-23, sandbox: Node 22, PostgreSQL 16, Chromium via Playwright; each executed in this phase)
| Suite | Result |
|---|---|
| Backend `npm test` | **171 / 171 pass** |
| Frontend unit `npm test` | **19 / 19 pass** |
| `npm run test:e2e` (contract 6 + browser cross-origin 13 + workflows 13 + sessions/accessibility 7 + credit 3) | **42 / 42 pass** |
| Same browser suite against the API-served production-style build (`E2E_SINGLE_ORIGIN=1`) | **13 / 13 pass** |
| `npm run db:migrate`, `db:seed`, `db:check` on a fresh database | migrations 001-003 applied, seed ok, `Database integrity: OK (15 checks)` |
| `npm run test:load` (1,067 students, 45,248 attendance rows, 50 concurrent) | **PASSED**: 30 classes submitted at once in 347 ms; 396 mixed requests at 497 req/s; slowest p95 343 ms; 0 failed requests; integrity clean; hot queries use indexes. Sandbox figures, not a capacity promise. |

### NOT verified (be aware; these are the first things your testing will check)
* **Windows scripts** `setup.bat`, `start.bat`, `start-production.bat`, `stop.bat`, `scripts\db-up.bat`: never executed (no Windows). Only their text/logic is checked by `scripts.test.js`.
* **Docker**: `docker-compose.yml` and the `Dockerfile` never built or run. The sandbox tests used a native PostgreSQL 16; the compose file uses PostgreSQL 17.
* **Real `npm run build` (Vite)**, `npm ci` and `npm install`: not run. The browser tests used an esbuild + Tailwind CLI stand-in build of the same sources (`build:sandbox`).
* **`npm audit`**: not run (registry unreachable). Lock-file versions were only listed, not checked against advisories.
* The browser test driver (`playwright`) is not in `package.json`; install it as described in `TESTING_GUIDE.md` to run `test:e2e` on your PC. The author never ran the test suites on Windows.
* Real WhatsApp Cloud API (never called), browsers other than Chromium, screen readers and real devices, multi-server deployments, human penetration test.
* One browser test (forced sign-out after an admin password reset) failed intermittently during Phase 6 for an unidentified reason (see 6d); it passed in all later runs including the final one.

### 6f. Post-delivery patch 1 (found during the user's first Windows test, 2026-11-24)
First real run on Windows: `setup.bat` completed (migrations 001-003, seed) and `npm run db:status` was correct. `npm run db:check` reported "attendance recorded on a school holiday: 5 rows". Cause: the user's database already held attendance from an earlier project version on 2026-11-20, and the seed then placed the demo holiday "School Founders Day" on that date. The application allows this by design (an admin may add a holiday over existing records), so no data was wrong. Fixes: (1) `seed.js` no longer inserts a demo holiday on a date that already has attendance; (2) `integrity.js` reports this situation as a **notice** (exit code 0) instead of a failure (the check count stays 15: 14 failures-type + 1 notice). Regression tests added (`seed.test.js`, `integrity.test.js`); backend suite now **173 / 173**. Files: `backend/database/seed/seed.js`, `backend/database/integrity.js`, `backend/tests/seed.test.js`, `backend/tests/integrity.test.js`, `TESTING_GUIDE.md`, `README.md`, this file.

## 7. Known issues / remaining limitations
* **Never executed here:** `setup.bat`, `start.bat`, `stop.bat`, `db-up.bat`, `start-production.bat` (no Windows); `docker-compose.yml` and the new `Dockerfile` (no Docker daemon); Vite build/dev/proxy and `npm ci` (npm blocked); real WhatsApp Cloud calls (mocked only; default stays SIMULATED). The sandbox build (esbuild + Tailwind CLI) compiled the same sources and is what the browser tests ran against.
* Browser coverage is Chromium only (no Firefox/Safari/Edge, no real phone, no screen reader). Automated accessibility audit added in Phase 6 (see 6d); no screen-reader or manual audit.
* Override reason is mandatory in the UI only (approved). `GET /holidays/check` is not used by any screen.
* Passwords for demo users are the documented `School@123`; real deployments must change them (see DEPLOYMENT.md).
* Rate-limiter counters are in memory (a restart resets them; per process). Sessions are now server-side (Phase 6) and survive restarts.
* No pagination on classes/teachers/holidays lists (small data sets).
* Documentation is complete (README, TESTING_GUIDE, PROJECT_STRUCTURE, DEPLOYMENT, API, DATABASE, FRONTEND, this file).

## 8. Exact next steps
1. (You) Unzip `school-attendance-system-FINAL.zip`, follow `README.md`, run `setup.bat` then `start.bat`; walk through the manual checklist in `TESTING_GUIDE.md` section B.
2. (You) Run the unverified items: `npm run build` in `frontend`, `npm audit` in both folders, `start-production.bat`, optionally `docker build`. Run the automated suites (`TESTING_GUIDE.md` section A) if you wish.
3. (You) Before real use: change demo passwords, follow the checklist in `DEPLOYMENT.md` section 4, set up backups and HTTPS.
4. Report any error text or unexpected behaviour back (with this file and the FINAL ZIP) and it will be fixed; no further development phases are planned.
