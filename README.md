<p align="center">
  <img width="100%" alt="ATTENDLY — Advanced School Attendance Management System" src="https://capsule-render.vercel.app/api?type=waving&color=0:071B30,50:087E92,100:059669&height=230&section=header&text=ATTENDLY&fontSize=65&fontColor=FFFFFF&fontAlignY=35&desc=ADVANCED%20SCHOOL%20ATTENDANCE%20MANAGEMENT%20SYSTEM&descSize=15&descAlignY=58&animation=fadeIn">
</p>

<div align="center">

# Attendance, accountability and parent communication

<img alt="Digital attendance | Secure administration | Parent notifications" src="https://readme-typing-svg.demolab.com?font=JetBrains+Mono&size=19&pause=1500&color=10B981&center=true&vCenter=true&width=650&lines=Digital+Attendance+Management;Secure+Role-Based+Administration;WhatsApp+Parent+Notifications">

![React](https://img.shields.io/badge/React-18-071B30?style=for-the-badge&logo=react)
![Node](https://img.shields.io/badge/Node.js-20%2B-071B30?style=for-the-badge&logo=nodedotjs)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Database-071B30?style=for-the-badge&logo=postgresql)
![Docker](https://img.shields.io/badge/Docker-Compose-071B30?style=for-the-badge&logo=docker)
![Tailwind](https://img.shields.io/badge/Tailwind-CSS-071B30?style=for-the-badge&logo=tailwindcss)
![WhatsApp](https://img.shields.io/badge/WhatsApp-Simulation%20default-071B30?style=for-the-badge&logo=whatsapp)

**Built by [Ammaar Quadri](https://github.com/ammaarquadri)**

[Overview](#overview) · [Features](#features) · [Architecture](#architecture) · [Quick start](#quick-start) · [Testing](#testing) · [Documentation](#documentation)

</div>

---

## Overview

Attendly is a full-stack school attendance management application designed to connect classroom attendance, administrative oversight and parent communication. Teachers record attendance, administrators maintain school records and review corrections, and absent-student notifications are handled through a configurable WhatsApp integration.

> **Release status:** The project handoff reports all seven development phases complete. Local Windows execution, Docker startup and the real production build were not verified by the original author. Real WhatsApp delivery is untested and disabled by default. This repository is a development project, not a certified production deployment.

| 2 authenticated roles | 7 development phases reported complete | 173 backend tests documented | 42 contract/browser tests documented |
| :---: | :---: | :---: | :---: |

## Features

| Teacher workspace | Administrator workspace | Parent communication |
| :--- | :--- | :--- |
| Class-specific access | Manage classes and students | Absence notifications |
| Daily attendance | Manage teachers and holidays | WhatsApp simulation |
| Present-by-default workflow | Attendance dashboards | Configurable Cloud provider |
| Attendance history | Corrections with mandatory reasons | Notification review and retry |
| School-local dates | Permanent audit trail | No real sending by default |

## Architecture

```mermaid
flowchart LR
    T[Teacher] --> UI[React / Vite / Tailwind]
    A[Administrator] --> UI
    UI -->|REST API| API[Node.js / Express]
    API --> SEC[Session and role checks]
    SEC --> DB[(PostgreSQL)]
    API --> N[Notification service]
    N --> SIM[Simulation - default]
    N -. Optional configured provider .-> WA[WhatsApp Cloud API]
    WA -. Real delivery unverified .-> P[Parent]
```

The development environment uses Docker Compose for PostgreSQL, a Node.js API and a Vite frontend. The production run mode is designed to serve the built frontend and API from one server.

## Attendance workflow

```mermaid
flowchart TD
    A[Teacher signs in] --> B[Open assigned class]
    B --> C[Students initially marked present]
    C --> D[Mark absent students]
    D --> E[Submit daily attendance]
    E --> F[Store attendance records]
    F --> G[Administrator dashboard]
    F --> H[Absence notification processing]
    H --> I[Simulated notification by default]
    G --> J[Correction with mandatory reason]
    J --> K[Audit trail]
```

School dates are calculated using `Asia/Kolkata`. Administrators can review historical records and correct attendance with a recorded reason.

## Technology

| Layer | Technologies |
| :--- | :--- |
| Frontend | React 18.3, Vite 6, Tailwind CSS 3.4, React Router 7, Axios, Lucide React |
| Backend | Node.js 20+, Express 4, REST APIs, ES modules |
| Database | PostgreSQL, node-postgres (`pg`), versioned SQL migrations |
| Authentication and security | bcryptjs, JSON Web Tokens, server-side sessions, Helmet, role checks, rate limits |
| Infrastructure | Docker, Docker Compose, Windows batch scripts |
| Testing | Node test runner, Playwright, API contract and database tests |
| Integration | WhatsApp Cloud API provider and simulation mode |

## Security and privacy

- Password hashing with bcryptjs; session-backed authentication and logout.
- Role checks on protected routes, input validation and parameterised SQL.
- Rate limiting and Helmet middleware.
- Attendance corrections require a reason and are recorded in the audit trail.
- Real WhatsApp messaging is disabled unless explicitly configured.
- Keep real student records, phone numbers, database exports, secrets and environment files outside the public repository.

These are documented application controls, not an independent security audit. Before real school use, rotate demo credentials, configure HTTPS, review dependencies and validate authorization, privacy and notification consent.

## Database and API

The PostgreSQL database uses versioned migrations, repeatable demo seeding and a read-only integrity checker. Documented domains include users and sessions, classes, students, attendance, holidays, notifications and audit records. Consult the database documentation for exact table names and relationships.

The REST API supports the teacher and administrator workflows. See [API documentation](API_DOCUMENTATION.md) for exact endpoints, request contracts and error codes.

## Quick start

### Prerequisites

- Windows 10/11 for the supplied batch scripts
- Node.js 20 or newer (LTS)
- Docker Desktop with the engine running
- Git and optionally Visual Studio Code

```cmd
git clone https://github.com/ammaarquadri/School-Attendance-System-Advanced.git
cd School-Attendance-System-Advanced
setup.bat
start.bat
```

Open [http://localhost:5173](http://localhost:5173). The API runs on port 5000. The setup script is documented as repeatable and designed to retain existing data.

### Demo accounts

| Role | Username | Password |
| :--- | :--- | :--- |
| Administrator | `admin` | `School@123` |
| Teacher | `teacher1` | `School@123` |
| Additional teachers | `teacher2`, `teacher3` | `School@123` |

These are documented local demo credentials only. Never expose a deployment with these credentials to the internet. Change them before real use.

### Run modes

| Command | Purpose |
| :--- | :--- |
| `setup.bat` | Install and initialize the development environment |
| `start.bat` | Start development frontend and API |
| `start-production.bat` | Build and serve the frontend and API on port 5000 |
| `stop.bat` | Stop services while retaining database data |

### Manual setup

From the project root:

```cmd
docker compose up -d postgres
cd backend
copy .env.example .env
npm run env:init
npm install
npm run db:migrate
npm run db:seed
npm run dev
```

In a second terminal, from the project root:

```cmd
cd frontend
copy .env.example .env
npm install
npm run dev
```

Only copy environment examples when the destination does not already exist. Never commit actual `.env` files. If upgrading an earlier installation, preserve the existing database and follow the migration instructions in the handoff.

## WhatsApp integration

| Mode | Behaviour |
| :--- | :--- |
| Simulation (default) | No real WhatsApp message is sent |
| WhatsApp Cloud | Optional provider; requires explicit configuration and real-delivery validation |

The application displays **WhatsApp: SIMULATED** when the provider is not configured. Real sending requires `NOTIFICATION_PROVIDER=whatsapp_cloud` and the appropriate `WHATSAPP_*` settings. Do not publish access tokens or actual parent phone numbers.

## Testing

| Suite | Documented coverage |
| :--- | :--- |
| Backend | 173 tests covering database, seed, scripts, security and API |
| Frontend unit | Date handling, validation and error messages |
| Contract and browser | 42 tests covering API contracts, sessions, layouts, accessibility and branding |
| Load testing | Throw-away database with 30 classes, approximately 1,000 students and 45,000 attendance rows |

These are documented suite sizes and workload descriptions, not a claim that a fresh run has passed.

```cmd
cd backend
npm test
npm run db:check
```

From the project root in another terminal:

```cmd
cd frontend
npm test
npm run build
npm run test:contract
```

For browser tests, follow [TESTING_GUIDE.md](TESTING_GUIDE.md) for PostgreSQL, `DATABASE_URL` and Playwright prerequisites. Use disposable test databases. Run `npm audit` in both application directories before release.

## Repository structure

```text
school-attendance-system/
├── backend/                  Express API, migrations and tests
├── frontend/                 React application and tests
├── docs/                     Supporting documentation
├── scripts/                  Project automation
├── docker-compose.yml        Database/service configuration
├── Dockerfile                Container build configuration
├── setup.bat                 Windows setup
├── start.bat                 Development startup
├── start-production.bat      Production-mode startup
├── stop.bat                  Service shutdown
└── README.md                 Project overview
```

## Documentation

| Guide | Purpose |
| :--- | :--- |
| [API documentation](API_DOCUMENTATION.md) | REST endpoints and contracts |
| [Database documentation](DATABASE_DOCUMENTATION.md) | Schema, migrations and integrity |
| [Frontend documentation](FRONTEND_DOCUMENTATION.md) | Screens, components and accessibility |
| [Project structure](PROJECT_STRUCTURE.md) | Source navigation |
| [Testing guide](TESTING_GUIDE.md) | Automated and manual acceptance checks |
| [Deployment](DEPLOYMENT.md) | Runtime settings and production checklist |
| [Project handoff](PROJECT_HANDOFF.md) | Development phases, decisions and limitations |

## Release checklist

- [ ] Review public source and documents for credentials and personal data.
- [ ] Run Windows setup and Docker startup on the target machine.
- [ ] Verify the actual production build and automated tests.
- [ ] Capture genuine teacher and administrator screenshots using synthetic records.
- [ ] Validate real WhatsApp delivery only in an authorized test environment.
- [ ] Complete production security and privacy checks before real use.

---

<div align="center">

### AMMAAR QUADRI

Software Engineering · Full-Stack Development · Cybersecurity · Research

[Portfolio](https://ammaarquadri.pages.dev) · [GitHub](https://github.com/ammaarquadri) · [LinkedIn](https://www.linkedin.com/in/ammaarquadri/)

**Attendly — Designed to simplify attendance. Built to support accountability.**

<img width="100%" alt="Created by Ammaar Quadri" src="https://capsule-render.vercel.app/api?type=waving&color=0:059669,50:087E92,100:071B30&height=125&section=footer&text=Created%20by%20Ammaar%20Quadri&fontSize=20&fontColor=FFFFFF&fontAlignY=70">

</div>
