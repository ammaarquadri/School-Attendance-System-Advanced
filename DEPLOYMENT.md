# DEPLOYMENT.md - running the School Attendance Management System for real use

**Verification status:** the API and web app are covered by automated tests (see `TESTING_GUIDE.md`). The Windows scripts, the Docker image/compose file and the real `vite build` were **not executed** by the author - treat your first run as their test, and report any error text.

Three ways to run it. All use the same code; WhatsApp stays in **SIMULATED** mode until you change `NOTIFICATION_PROVIDER` yourself.

| Mode | Command (Windows CMD, project folder) | Address | Use for |
|---|---|---|---|
| Development | `start.bat` | http://localhost:5173 (API on 5000) | changing code; the Vite server forwards `/api` to the API, so there is no CORS to configure |
| Production-style on one PC | `start-production.bat` | http://localhost:5000 | the school office PC: one server window serves the API **and** the web app |
| Container | see below | http://host:5000 | a server / VPS (**not verified here: no Docker daemon in the authoring environment**) |

## 1. One-PC production style
`setup.bat` once, then `start-production.bat`. It starts PostgreSQL (Docker), applies migrations, builds the web app (`frontend\dist`), and runs `npm start` with `NODE_ENV=production`. Stop with `stop.bat`. Other computers on the school network can open `http://<this-pc-ip>:5000` (allow the port in Windows Firewall). The login page, the API and the app share one origin, so no CORS settings are needed.

## 2. Settings that matter (backend\.env)
| Variable | Meaning |
|---|---|
| `JWT_SECRET` | at least 32 random characters (`npm run env:init` creates it). The server refuses to start with a weak one. |
| `DATABASE_URL` | PostgreSQL connection. Back up this database. |
| `SCHOOL_NAME`, `SCHOOL_TIMEZONE` | text in parent messages; time zone for "today" (default Asia/Kolkata) |
| `CLIENT_ORIGIN` | only needed when the web app is served from a *different* address than the API. `localhost` and `127.0.0.1` are accepted interchangeably. The address that serves the API is always accepted. |
| `TRUST_PROXY` | default `loopback`. Behind a reverse proxy set the number of proxies (e.g. `1`) so the login limiter sees real client IPs; `false` if the API is exposed directly. |
| `FRONTEND_DIST` | folder of the built web app (default `..\frontend\dist`). |
| `API_RATE_LIMIT_PER_MINUTE` | flood guard per IP for the whole API (default 1200; `0` switches it off). Login attempts have their own limiter. |
| `DB_SSL` | `true` = TLS with certificate check, `no-verify` = TLS without check (only if your host cannot offer a valid certificate). Hosted neon.tech URLs use verified TLS automatically. |
| `DB_POOL_MAX` | maximum database connections (default 10). |
| `BCRYPT_ROUNDS`, `JWT_EXPIRES_IN` | validated at start-up: in production rounds must be 10-15 and the token lifetime at most 7 days; the server refuses to start with nonsensical values and says which. |
| `NOTIFICATION_PROVIDER` | `simulated` (default, sends nothing) or `whatsapp_cloud` (needs `WHATSAPP_*`; not verified against the real Meta API). |

## 3. Container
```
docker build -t attendly .
docker run -d --name attendly -p 5000:5000 -e DATABASE_URL=... -e JWT_SECRET=... -e SCHOOL_NAME="Your School" attendly
```
The image applies pending migrations at start (safe, never destructive) and does **not** seed demo data. Put it behind an HTTPS reverse proxy for internet use (the app itself speaks plain http; the Content-Security-Policy deliberately has no `upgrade-insecure-requests` so that plain-http school networks work - add it at the proxy if you use https).

## 4. Before real use
* Change the demo passwords (`admin`, `teacher1..3` use `School@123`) or delete the demo users; create real teacher accounts in Admin > Teachers.
* Create real classes and students; demo rows are flagged `is_demo`.
* The server warns in its log at start-up if a demo account still uses `School@123` (and the web app shows a banner to that user). Treat that as unfinished setup.
* Production database account: the Docker setup runs the app as the database *superuser* for convenience. For a real deployment create a dedicated role that owns only the `school_attendance` database (no SUPERUSER / CREATEDB / CREATEROLE) and put that in `DATABASE_URL`.
* Sign-in tokens are kept in the browser's `localStorage`. The Content-Security-Policy only allows scripts from the app itself and the code never injects raw HTML, which is the main mitigation; still serve the app over HTTPS and keep the browser/PC patched.
* Run `npm run db:check` (in `backend`) now and then: a read-only integrity report. Run `npm audit` in `backend` and `frontend` on a machine with internet access and apply fixes.
* Back up the PostgreSQL volume `school_postgres_data` regularly (for example `docker exec school-postgres pg_dump -U school_user school_attendance > backup.sql`).
* HTTPS and a firewall are your responsibility if the app is reachable from outside the school.

## 5. Backup, restore, upgrade
**Backup** (Command Prompt, database container running; `>` writes a file next to where you run it):
```
docker exec school-postgres pg_dump -U school_user school_attendance > backup-2026-11-23.sql
```
Keep copies off the PC. Test a restore at least once.
**Restore into an empty database** (stop the app first; this replaces data in that database):
```
docker exec -i school-postgres psql -U school_user -d school_attendance < backup-2026-11-23.sql
```
**Upgrade to a newer version of this project:** back up, replace the project files (keep your `backend\.env`), run `setup.bat` (or `cd backend` and `npm install`, `npm run db:migrate`), then `start-production.bat`. Migrations are versioned and checksummed: never edit an applied migration; the migrator refuses a modified one.

## 6. HTTPS / reverse proxy (internet or Wi-Fi with untrusted users)
The app speaks plain http on port 5000. Put a reverse proxy in front (Caddy, nginx, IIS ARR, a cloud load balancer) that terminates HTTPS and forwards to `http://localhost:5000`, passing `X-Forwarded-For` and `X-Forwarded-Host`. Then set in `backend\.env`: `TRUST_PROXY=1` (number of proxies) so the login limiter and the audit/session records see real client addresses. Example Caddyfile: `school.example.org { reverse_proxy localhost:5000 }`. Do not expose PostgreSQL (port 5432 is bound to 127.0.0.1 by the compose file).

## 7. Turning on real WhatsApp (optional, **not verified against Meta**)
Leave `NOTIFICATION_PROVIDER=simulated` until you have a WhatsApp Business Cloud API account with an approved template. Then set `NOTIFICATION_PROVIDER=whatsapp_cloud`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_TEMPLATE_NAME` (template with 3 body variables: student, class, date) and restart. The top-bar badge changes to **LIVE**. Test with one student whose number is yours before enabling it for everyone. Keep the token only in `backend\.env` (never commit or share it).

## 8. Health check and logs
`GET /api/health` returns 200 `{status:"ok", database:"connected", notifications:"simulated", serverTime, schoolDate}` or 503 when the database is unreachable (the Docker image uses it as its healthcheck). Logs go to the console window / `docker logs`; they never contain passwords or tokens. Failed logins are logged with username, IP and request id.

## 9. Do not use these in production
`db:reset` (deletes all data; refuses when `NODE_ENV=production`), `db:seed` (adds demo users with a published password), `npm run test:load` and the test suites (create/drop throw-away databases and need CREATEDB rights).
