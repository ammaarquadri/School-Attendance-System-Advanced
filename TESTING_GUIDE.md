# TESTING_GUIDE.md - testing the School Attendance Management System on Windows

Two parts: **(A) automated tests** (one command each, they build their own throw-away databases and never touch your real data) and **(B) a manual acceptance checklist** you can follow in the browser. Everything is typed in **Command Prompt (cmd)** from the project folder.

> WhatsApp is in **SIMULATED** mode unless you changed `NOTIFICATION_PROVIDER` yourself. Nothing in this guide sends a real message. The top bar shows **WhatsApp: SIMULATED**.

## 0. What was and was not verified before you received this
| Item | Status |
|---|---|
| Backend tests (173), frontend unit tests (19), API-contract + browser tests (42) | **Executed** by the author on Linux (Node 22, PostgreSQL 16, Chromium). Counts and dates are in `PROJECT_HANDOFF.md` section 6e. |
| `setup.bat`, `start.bat`, `start-production.bat`, `stop.bat`, `scripts\db-up.bat` | **Never executed** (the authoring environment has no Windows and no Docker). Their logic is tested only by reading/static checks in `backend/tests/scripts.test.js`. **This is the first thing your testing will verify.** |
| Docker (`docker-compose.yml`, `Dockerfile`) | **Not executed.** |
| `npm run build` (real Vite build) | **Not executed** (no package downloads were possible). A stand-in build with esbuild + Tailwind CLI was used by the browser tests. |
| `npm audit` | **Not executed** (registry unreachable). Run it yourself (section A6). |
| Real WhatsApp | **Never called** (simulated provider only). |
| Browsers other than Chromium, screen readers, real phones | **Not tested.** |

## A. Automated tests

### A1. Prerequisites
* Node.js 20+ and Docker Desktop (running) - see `README.md`.
* Run `setup.bat` once (installs packages, starts PostgreSQL in Docker, creates `backend\.env` and `frontend\.env`, migrates and seeds).
* The tests need a PostgreSQL user that may create databases. The Docker user `school_user` can. If you used another database, point `DATABASE_URL` at a user with CREATEDB rights.

### A2. Backend tests (about 2-4 minutes)
```
cd backend
npm test
```
`DATABASE_URL` is read from `backend\.env`. To override it for one window:
```
set DATABASE_URL=postgresql://school_user:SchoolDB%40123@localhost:5432/school_attendance
```
Expected last lines: `# tests 173` / `# pass 173` / `# fail 0`.
What is covered: migrations (fresh and upgrade from the original schema), seed idempotency, scripts and `.env` safety, authentication, sessions and logout, role permissions for **every route** (generated from the real route table), attendance rules (today only, holidays, duplicates, roster completeness), admin corrections and audit trail, notifications (simulated, failures, retry, cancel), hostile input (SQL injection, NUL bytes, huge values, prototype pollution), rate limits, configuration validation, log hygiene, database integrity checker.

Run one file: `node --test --test-concurrency=1 tests\api.security.test.js`

### A3. Frontend unit tests (seconds)
```
cd frontend
npm test
```
Expected: `# tests 19` / `# pass 19`. (School-timezone date logic, validators, error messages.)

### A4. API-contract and browser tests (about 3-6 minutes)
One-time install of the browser driver (needs internet, about 150 MB):
```
cd frontend
npm i -D playwright
npx playwright install chromium
```
Then:
```
set DATABASE_URL=postgresql://school_user:SchoolDB%40123@localhost:5432/school_attendance
npm run test:e2e
```
Expected: `# tests 42` / `# pass 42` / `# fail 0`. Suites: contract (6), cross-origin browser flows (13), production single-origin workflows (13), sessions + accessibility audit (7), M.A.Q. credit (3).
* Each suite starts its own API (port 5190) and web server (port 5191) with a throw-away database. **Do not run two browser suites at the same time** (fixed ports); close `start.bat` windows if the ports are busy, or set `E2E_API_PORT` / `E2E_WEB_PORT`.
* Production layout only: `set E2E_SINGLE_ORIGIN=1` then `node --test --test-concurrency=1 tests\e2e\e2e.test.mjs`.
* If a browser test fails once and passes when repeated, tell me: one security test ("admin resets a password, teacher's open browser is signed out") failed intermittently during Phase 6 for an unidentified reason; on failure it now prints URL, API responses and page text.
* These suites build the web app with `tests\e2e\sandbox-build.mjs` (esbuild + Tailwind). They do **not** replace the real build in A5.

### A5. Real production build (not yet verified by the author)
```
cd frontend
npm run build
```
Expected: `frontend\dist` is created without errors. Then `start-production.bat` serves it. Please report any error text.

### A6. Dependency audit (not yet verified by the author)
```
cd backend
npm audit
cd ..\frontend
npm audit
```
Review the findings; `npm audit fix` applies safe fixes (then re-run the tests above). Do not use `--force` without reading what it changes.

### A7. Database integrity report (read-only)
```
cd backend
npm run db:check
```
Expected: `Database integrity: OK (15 checks, nothing found).` Exit code 0 = clean, 1 = findings (nothing is changed), 2 = could not run.

### A8. Load / performance test (optional, about 1-2 minutes)
```
cd backend
npm run test:load
```
Uses a throw-away database (about 1,000 students, 45,000 attendance rows). Prints a latency table and must finish with `LOAD TEST PASSED`. Variables: `LOAD_CLASSES`, `LOAD_STUDENTS`, `LOAD_DAYS`, `LOAD_CONCURRENCY`. Numbers depend on your PC; the author's sandbox figures are in `PROJECT_HANDOFF.md`.

## B. Manual acceptance checklist
Start the app: `start.bat` (development, http://localhost:5173) or `start-production.bat` (http://localhost:5000). Demo logins (password `School@123`): `admin`, `teacher1` (Class 1-A), `teacher2` (1-B), `teacher3` (2-A). Tick each line.

### B1. Start-up and scripts
- [ ] `setup.bat` finishes with "Setup complete" (run it twice: the second run changes nothing and deletes nothing).
- [ ] `start.bat` opens two windows (API, web) and the login page loads at http://localhost:5173.
- [ ] http://localhost:5000/api/health shows `"status":"ok"` and `"notifications":"simulated"`.
- [ ] `stop.bat` stops both windows and the database container; `start.bat` afterwards still shows your data.
- [ ] `start-production.bat` builds the app and serves everything at http://localhost:5000 (refreshing a deep link such as `/admin/students` still works).

### B2. Login, session, branding (every role)
- [ ] The login form starts empty; wrong password shows a clear message; 10 wrong attempts show a "try again in N minutes" message.
- [ ] After login with a demo account an amber banner says you are using the published demo password; after changing the password it disappears.
- [ ] **Sign out**, then press the browser Back button: you stay on the login page. Open a second browser/profile, log in as the same user, sign out in the first: the second stays signed in.
- [ ] "Created by M.A.Q." is visible on the login page and at the bottom of every admin and teacher page (also on a phone-width window, about 390 px wide). Clicking it opens LinkedIn in a **new tab** and the app stays open.
- [ ] Header shows the school date in Asia/Kolkata and the **WhatsApp: SIMULATED** badge.

### B3. Teacher (`teacher1`)
- [ ] Dashboard shows the assigned class (1-A) with Pending/Completed, statistics and upcoming holidays; no other teacher's classes.
- [ ] Take attendance: everybody starts Present; tap two students to Absent; the confirmation lists exactly those two; submit. A success message says notifications were **simulated**.
- [ ] Re-opening the class shows saved statuses and no way to submit twice (409 "already submitted" if forced).
- [ ] History shows the submission. Past dates cannot be edited by a teacher.
- [ ] Pasting `http://localhost:5173/admin` into the address bar does not show admin screens (redirect or "not allowed").
- [ ] On a holiday (create one as admin for today) the class shows Holiday and cannot be submitted.

### B4. Admin (`admin`)
- [ ] Dashboard totals match what the teachers submitted; pending classes are listed.
- [ ] Classes: create, edit, set class teacher, deactivate; delete works only for an empty class.
- [ ] Students: add (roll number automatic), edit, search (try `%` and `'`: no error), deactivate/reactivate; open a student's attendance history.
- [ ] Teachers: create a teacher with a temporary password; sign in as that teacher in another browser: you are forced to change the password first. Reset the password as admin while that teacher is signed in: the teacher's open page is sent to the login page with "Your session has ended".
- [ ] Attendance correction: pick a past date and change one student Absent -> Present; a **reason is required**; the audit trail shows old/new status, reason, who and when.
- [ ] Notifications: simulated messages are listed as Sent; the student without a number shows Failed with a reason; Retry works only on Failed; a correction to Present cancels an unsent message.
- [ ] Holidays: add, edit, delete; one per date.
- [ ] Audit trail and activity log screens load and are read-only.

### B5. Failure scenarios
- [ ] Stop the API window while the web app is open: screens show a friendly "cannot reach the server" message with Retry, not a blank page; start the API and press Retry.
- [ ] Stop Docker/PostgreSQL: `http://localhost:5000/api/health` answers 503 `database: disconnected`; after restart it recovers without restarting the API.
- [ ] Double-click the Submit button: only one submission is stored.
- [ ] Set the Windows clock a day ahead: the app still uses the **server** clock for "today".

### B6. Accessibility and mobile (quick)
- [ ] Tab through the login form and a modal with the keyboard only; Escape closes dialogs and focus returns to the button that opened them.
- [ ] Resize the window to about 390 px: menu button opens the side menu, tables scroll inside their cards, nothing forces sideways scrolling of the whole page.

## C. Troubleshooting
| Symptom | Fix |
|---|---|
| `DATABASE_URL must be set` | Run from the `backend` folder with `backend\.env` present, or `set DATABASE_URL=...` (see A2) |
| `permission denied to create database` | Use the Docker `school_user` or a role with CREATEDB |
| `Playwright not found` | `npm i -D playwright` then `npx playwright install chromium` in `frontend` |
| `EADDRINUSE 5190/5191` | Another browser suite is running; wait or set `E2E_API_PORT`/`E2E_WEB_PORT` |
| Tests hang at start | Docker Desktop is not running or PostgreSQL is not ready: `docker ps`, then `scripts\db-up.bat` |
| `JWT_SECRET ... placeholder` | `cd backend` then `npm run env:init` |
| A script window closes instantly | Open cmd yourself, run the `.bat` there, and copy the message |
