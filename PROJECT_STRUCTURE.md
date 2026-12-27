# PROJECT_STRUCTURE.md - what is where

```
school-attendance-system/
├─ setup.bat · start.bat · start-production.bat · stop.bat      Windows scripts (safe: never delete data)
├─ scripts/db-up.bat                                            starts (or reuses) the PostgreSQL container
├─ docker-compose.yml                                           PostgreSQL 17 for local use (named volume school_postgres_data)
├─ Dockerfile                                                   production image: builds the web app, runs API + web on port 5000
├─ .env.example                                                 optional root settings for docker-compose (POSTGRES_*)
├─ README.md · TESTING_GUIDE.md · DEPLOYMENT.md                 setup / testing / deployment
├─ API_DOCUMENTATION.md · DATABASE_DOCUMENTATION.md · FRONTEND_DOCUMENTATION.md
├─ PROJECT_HANDOFF.md                                           status of all 7 phases, decisions, test results, limitations
├─ docs/Project_Documentation.pdf                               the original specification (MVP-era; the .md files above are current)
├─ backend/                                                     Node 20+/Express API (ESM)
│  ├─ package.json · package-lock.json · .env.example
│  ├─ src/
│  │  ├─ server.js            process start-up: config check, DB pool, timeouts, graceful shutdown
│  │  ├─ app.js               createApp({pool, config, clock, provider, log, staticDir}): middleware, routes, static web app
│  │  ├─ config/              env.js (validated settings), db.js (pool, TLS, timeouts), pgTypes.js (dates as strings)
│  │  ├─ middleware/          auth.js (token + live session + roles), errorHandler.js, rateLimiter.js (login + API flood guard)
│  │  ├─ routes/              auth.js, common.js (health, holiday check), teacher.js, admin.js
│  │  ├─ controllers/         thin HTTP layer: authController, teacherController, adminController
│  │  ├─ services/            business rules: attendance, classes, students, teachers, holidays, dashboard, reports, audit,
│  │  │                       sessionService (login sessions), notificationService + notifications/providers (simulated, whatsappCloud)
│  │  ├─ validators/          rules.js, schemas.js (in-house input validation)
│  │  └─ utils/               dates (school timezone), errors, messages (WhatsApp text), pagination, passwords, phone
│  ├─ database/
│  │  ├─ migrations/          001 initial schema · 002 integrity/audit/notifications · 003 user_sessions (versioned, checksummed)
│  │  ├─ migrate.js           up | status | reset (reset needs an explicit confirmation flag)
│  │  ├─ seed/seed.js         demo data (idempotent, flagged is_demo)
│  │  └─ integrity.js         read-only integrity checker (npm run db:check)
│  ├─ scripts/                init-env.js (creates .env with a random JWT_SECRET) · load-test.mjs
│  └─ tests/                  node:test suites + helpers (apiHarness.js, testdb.js) + fixtures (legacy schema)
└─ frontend/                                                    React 18 + Vite 6 + Tailwind 3
   ├─ package.json · vite.config.js · tailwind.config.js · postcss.config.js · index.html · .env.example
   ├─ src/
   │  ├─ main.jsx · App.jsx   entry and routes (role guards)
   │  ├─ pages/               Login, ChangePassword, NotFound · admin/* (9 screens) · teacher/* (4 screens)
   │  ├─ components/          Layout.jsx (sidebar, header, banner, shared footer) · Credit.jsx (M.A.Q. credit) · ModeBadge.jsx · ui/index.jsx
   │  ├─ context/             AuthContext (session, logout), SystemContext (server clock/mode), ToastContext
   │  ├─ services/            api.js (axios, 401 handling) · endpoints.js (one function per API call)
   │  ├─ hooks/ · lib/        useAsync/useForm/useDebounce · dates (Asia/Kolkata), errors, format, validators
   │  └─ styles.css
   └─ tests/
      ├─ unit/                dates, validators, error-format
      └─ e2e/                 harness.mjs (real API + throw-away DB + web server) · contract · e2e · workflows · security · branding · sandbox-build.mjs
```

## Files you are most likely to touch
| Goal | File |
|---|---|
| School name in WhatsApp text, time zone, limits | `backend/.env` (see `backend/.env.example`) |
| Change who can do what | `backend/src/routes/*.js` (role guards) and `backend/tests/api.security.test.js` (route-table test) |
| Attendance rules | `backend/src/services/attendanceService.js` |
| WhatsApp message text | `backend/src/utils/messages.js` |
| Real WhatsApp provider | `backend/src/services/notifications/providers/whatsappCloud.js` (not verified against Meta) |
| Database change | **add** a new numbered file in `backend/database/migrations/` (never edit an applied one) |
| Screen layout, footer, credit | `frontend/src/components/Layout.jsx`, `Credit.jsx` |
| Colours / styling | `frontend/tailwind.config.js`, `frontend/src/styles.css` |

## What is deliberately not in the package
`node_modules/` (run `setup.bat`), real `.env` files (created by `setup.bat`), `frontend/dist` (created by the build), log and temporary files.
