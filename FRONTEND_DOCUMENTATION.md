# FRONTEND_DOCUMENTATION.md - Attendly web app (React + Vite + Tailwind)

Final (Phase 7). Talks only to the REST API in `API_DOCUMENTATION.md`. All school dates are in **Asia/Kolkata** (`VITE_SCHOOL_TIMEZONE`, default `Asia/Kolkata`); "today" is never derived from UTC.

## Screens
**Everyone:** Login (empty form, validation, clear errors, rate-limit message), Change password (also forced for new/reset accounts), Not found.
**Teacher:** Dashboard (own name, school date, assigned classes with Pending/Completed/Holiday, statistics, upcoming holidays) - Take attendance (everyone starts Present, tap to mark Absent, search, all present/absent, confirmation listing the absentees, summary after submit, read-only afterwards, holiday/locked/past-date explanations) - Class history.
**Admin:** Dashboard (real totals, attendance rate, completed/pending classes, per-class table, recent activity, 7-day trend, date picker) - Classes (create/edit/activate/deactivate/delete with safe-delete rules, class teacher) - Class detail (attendance for any past date, **correction with a mandatory reason**, history, students) - Students (search, filters, pagination, create/edit/deactivate, phone normalisation shown, student detail with attendance history) - Teachers (create account with temporary password, edit, deactivate, reset password) - Holidays (CRUD, warnings) - WhatsApp notifications (filters, status counts, details, **retry**, simulation notice) - Audit trail (attendance corrections and management actions).
**Always visible:** a "WhatsApp: SIMULATED" badge in the top bar (from `/api/health`); notification screens and the submit summary repeat that nothing is sent to parents. If the provider is `whatsapp_cloud` the badge turns into "LIVE".

## B12 fixes
| Old bug | Now |
|---|---|
| Wrong route parameter on the attendance page | Routes use `:id`, read with `useParams` |
| `s.saved` / saved state never shown | Statuses come from the server after load and after every submit |
| No 401 handling | One axios interceptor raises `auth:expired`; AuthContext clears the session and shows "session expired" on the login page |
| Prefilled login | Empty fields; demo password is never rendered |
| Hard-coded greeting | Name comes from the signed-in account |
| UTC dates | `lib/dates.js` (Intl, Asia/Kolkata) everywhere |

## Structure (`frontend/src`)
`main.jsx`, `App.jsx` (routes, role guards) - `context/` (Auth, Toast, System) - `services/api.js` (axios, 401/403 handling), `endpoints.js` (one function per API call) - `hooks/` (`useAsync` loading/error/reload, `useForm` validation + server field errors, `useDebounce`) - `lib/` (`dates`, `validators`, `errors`, `format`) - `components/` (`Layout`, `ModeBadge`, `ui/index.jsx` kit: Button, Input/Select/Textarea, Modal, ConfirmDialog, Table, Pagination, Alert, Badge, Skeleton, EmptyState, ErrorState, StatCard) - `pages/` (`teacher/`, `admin/`).
Every data screen has a loading skeleton, an error state with Retry, and an empty state. Forms validate before sending and show server messages next to the field. Success/error toasts are announced to screen readers. Layout is responsive (sidebar becomes a menu under 1024 px; tested at 390 px wide with no horizontal scroll).

## Configuration
`frontend/.env`: `VITE_API_URL` (default and recommended: `/api` - relative, so the browser only talks to the address that served the app), `VITE_PROXY_TARGET` (dev/preview server only: where the backend is, default `http://localhost:5000`), optional `VITE_SCHOOL_TIMEZONE`. Only non-secret values belong there. A full URL in `VITE_API_URL` still works (older `.env` files from Phase 2 do); then the backend `CLIENT_ORIGIN` must allow the app's address.
**Clock**: after login the app calls `/api/health`, measures the offset to the server clock and uses it for every "today" (`lib/dates.js: schoolNow`), re-syncing every 10 minutes. Screens wait for this first contact ("Connecting to the server...") so none starts with a wrong date, even on a PC with a wrong clock or time zone.

## Tests
* `npm test` - 19 unit tests (`tests/unit`, `node:test`, no packages): school-timezone date logic, validators, error-message mapping.
* `npm run test:e2e` - 42 tests (`tests/e2e`) against the real Express backend and a throw-away PostgreSQL: `contract.test.mjs` (6), `e2e.test.mjs` (13, Chromium, cross-origin and single-origin), `workflows.test.mjs` (13), `security.test.mjs` (7: logout revokes the server session, demo-password banner, forced sign-out after reset, automated accessibility audit of all screens at 1280 px and 390 px, dialog focus handling, keyboard login), `branding.test.mjs` (3: credit on every screen, secure new-tab link, mobile layout).
  The first browser suite covers: Covers login, route guards, teacher submit and lock, admin dashboard, override with mandatory reason + audit trail, creating a teacher/class/students and the forced password change, notifications retry, holidays, expired/deactivated sessions, mobile layout, no console errors.
* `npm run build:sandbox` (`tests/e2e/sandbox-build.mjs`) compiles the same sources with esbuild + Tailwind CLI. It exists for environments where Vite cannot run; **use `npm run build` for the real production build**.

## Phase 6-7 additions
* **Sessions:** Sign out calls `POST /auth/logout` (best effort) before clearing local storage; a 401 `SESSION_ENDED` (password reset, deactivation, logout elsewhere) clears the session and shows "Your session has ended. Please sign in again." on the login page.
* **Demo-password banner** (`Layout.jsx`) while `user.warnings` contains `DEFAULT_DEMO_PASSWORD`; removed after the password is changed.
* **Accessibility:** one `h1` per screen, `main` landmark, labelled controls, contrast >= WCAG AA (4.5:1) verified by script, dialogs trap focus/close on Escape/restore focus, toasts announced via live regions. Not covered: screen-reader testing.
* **Credit footer:** `components/Credit.jsx` ("Created by M.A.Q." -> https://www.linkedin.com/in/ammaarquadri/, `target=_blank rel="noopener noreferrer"`) is rendered by `Layout.jsx` (all signed-in pages) and `Login.jsx`. Change the text/URL in that one file.
