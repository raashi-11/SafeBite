# SafeBite 2.0 — Smart Food Safety Complaint, Restaurant Management and Inspection Platform

A MERN full-stack academic project that expands the earlier hackathon *Restaurant Complaint Tracker* (kept in `legacy-hackathon-reference/`).

> **Academic demonstration application.** It is not an officially authorised government platform. Zone mappings, SLA values and all demo data are illustrative.

## 1. Problem statement
Consumers need one place to report food-safety issues at restaurants. Complaints must be validated, categorised, prioritised, routed to the right food safety officer, investigated and resolved. Restaurants need to see complaints against them and respond with corrective actions. Officers need to record inspection findings. Administrators need to manage users, restaurants, officers, routing rules, the dispatch queue and statistics. SafeBite brings these workflows into one platform.

## 2. Roles and features

| Role | Can do |
|---|---|
| **Consumer** | Register, submit complaints (auto or manual ID, live classification preview, optional photos), track status and history, receive notifications, give feedback after resolution, download the inspection PDF for their complaint |
| **Restaurant** | Register with a 3-letter prefix, see only its own complaints (consumer identity hidden), respond with corrective actions and evidence, edit its contact details, view statistics |
| **Food safety officer** | See only assigned cases, update status, record inspections (findings, result, recommendations, evidence), download PDF reports, see workload vs capacity |
| **Administrator** | Overview analytics, all complaints with filters, users (deactivate/reactivate), restaurants (add/edit/deactivate), officers (capacity/availability), routing rules (add/edit/deactivate/delete), dispatch queue, manual assignment, activity log |

Core rules (all in `server/utils/rules.js` + `server/services/routing.js`):
* **Complaint ID** `COMP-YYYYMMDD-AAA1234`, validated three ways: DFA, regular expression and a real calendar-date check (leap years handled). The 3-letter code must equal the restaurant prefix.
* **Categories**: Hygiene, Adulteration, Mislabeling, Foreign-Object, Service. No match → *Unclassified* → manual review at the central desk. If several match, the highest-risk wins.
* **Priority**: P1 Adulteration/Foreign-Object, P2 Hygiene, P3 Mislabeling, P4 Service/Unclassified. *Emergency* urgency forces P1.
* **SLA (illustrative)**: P1 48 h, P2 96 h, P3 168 h, P4 240 h, Emergency 24 h.
* **Routing**: prefix → zone rule → primary officer → backup officer → central fallback → dispatch queue. Officers must be active, available and under capacity.
* **Queue**: ordered by *effective* priority, then FIFO. **Aging** promotes a waiting complaint one level per full 24 h (never below P1) and the promotion is saved when dispatched.
* **Routing changes never silently move existing complaints**; they affect future complaints only. Every assignment is stored (history kept).

## 3. Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI[React 18 + Vite SPA<br/>React Router · Axios · Chart.js · Lucide]
  end
  subgraph Server[Node.js + Express]
    MW[helmet · CORS · rate-limit · input sanitiser · JWT auth · RBAC]
    R[Routes: auth · complaints · restaurants · admin · notifications · uploads · stats]
    S[Services: routing/dispatch · notify · mailer · uploads]
    IO[Socket.IO<br/>JWT-authenticated, per-user rooms]
  end
  DB[(MongoDB<br/>Mongoose)]
  CL[(Cloudinary<br/>optional)]
  SM[(SMTP<br/>optional)]
  UI -- REST /api + JWT --> MW --> R --> S --> DB
  UI <-- real-time events --> IO
  S --> IO
  S -- signed upload --> CL
  S -- reset email --> SM
```

### Complaint lifecycle
```mermaid
stateDiagram-v2
  [*] --> Pending: consumer submits (ID validated, classified, SLA set)
  Pending --> Assigned: primary / backup / central fallback / manual review
  Pending --> Pending: no eligible officer → dispatch queue (aging applies)
  Pending --> Rejected: admin rejects
  Assigned --> InProgress: officer starts / records inspection
  InProgress --> InformationRequested
  InformationRequested --> InProgress
  Assigned --> Resolved
  InProgress --> Resolved: note required
  InProgress --> Rejected: note required
  Resolved --> [*]: consumer feedback (once)
  Rejected --> [*]
```
(Restaurant responses and corrective actions can be added at any time before rejection; each step notifies the relevant parties.)

### Database collections and relationships
```mermaid
erDiagram
  USER ||--o| RESTAURANT : "owns (restaurant role)"
  USER ||--o{ COMPLAINT : "files (consumer)"
  USER ||--o{ COMPLAINT : "assigned to (officer)"
  RESTAURANT ||--o{ COMPLAINT : "receives"
  COMPLAINT ||--o{ ASSIGNMENT : "assignment history"
  USER ||--o{ ASSIGNMENT : "officer"
  COMPLAINT ||--o{ INSPECTION : "has"
  USER ||--o{ INSPECTION : "records (officer)"
  USER ||--o{ NOTIFICATION : "receives"
  USER ||--o{ ACTIVITYLOG : "acts"
  ROUTINGRULE }o--|| USER : "primary officer"
  ROUTINGRULE }o--|| USER : "backup officer"
  ROUTINGRULE }o..o| RESTAURANT : "matches by 3-letter prefix"
```
Collections: `users`, `restaurants`, `complaints` (embedded status `history[]`), `assignments`, `routingrules`, `inspections`, `notifications`, `activitylogs`.

## 4. Folder structure
```
SafeBite/
├─ package.json            root helper scripts
├─ render.yaml             optional single-service deployment blueprint
├─ server/
│  ├─ server.js            entry: env validation → DB → HTTP + Socket.IO
│  ├─ app.js               Express app factory (testable)
│  ├─ socket.js            JWT-authenticated Socket.IO
│  ├─ config/              env validation, db connection
│  ├─ middleware/          auth (JWT + RBAC), sanitize, error handler
│  ├─ models/index.js      8 Mongoose models
│  ├─ routes/              auth, complaints, restaurants, admin, misc(notifications/uploads/stats/rules/health)
│  ├─ services/            routing (assign/queue/aging), notify, mailer, uploads (Cloudinary)
│  ├─ utils/               rules (DFA/regex/classify/priority/SLA), validate, http, pdf
│  ├─ scripts/create-admin.js
│  ├─ seed.js              development demo data
│  └─ tests/               node:test + Supertest (real MongoDB test DB)
├─ frontend/
│  └─ src/ (App, api, auth, ui, styles.css, pages/{Auth,Dashboard,Complaints,Admin,Account}.jsx, __tests__/)
├─ docs/                   API.md, TEST-REPORT.md, TEST-PLAN.md, ORIGINAL_AUDIT_REPORT.md
└─ legacy-hackathon-reference/   original Python hackathon prototype (reference only)
```

## 5. Prerequisites (Windows)
* **Node.js 20 or newer** (https://nodejs.org) — check with `node -v`
* **MongoDB Community Server** running locally on `mongodb://127.0.0.1:27017` (a standalone server is fine; no replica set is needed)
* VS Code (optional)

## 6. Installation and run (Windows — PowerShell, from the project folder)
```powershell
npm --prefix server install
npm --prefix frontend install

copy server\.env.example server\.env
# generate a strong secret and paste it after JWT_SECRET= in server\.env
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"

npm --prefix server run seed        # development demo data (see §8)
npm --prefix server run dev         # API  → http://localhost:5000   (terminal 1)
npm --prefix frontend run dev       # UI   → http://localhost:5173   (terminal 2)
```
The server **refuses to start** if `JWT_SECRET` is missing, shorter than 32 characters or still the placeholder.

## 7. Environment configuration (`server/.env`)
| Variable | Required | Purpose |
|---|---|---|
| `MONGODB_URI` | yes | MongoDB connection string |
| `JWT_SECRET` | yes | 32+ random characters; no fallback exists |
| `CLIENT_URL` | prod | Comma-separated allowed origins; first one is used in reset links |
| `NODE_ENV`, `PORT`, `JWT_EXPIRES_IN`, `BCRYPT_ROUNDS` | no | Defaults: development, 5000, 7d, 12 |
| `SMTP_HOST/PORT/SECURE/USER/PASS/FROM` | no | Password-reset email. **If SMTP_HOST is empty in development the reset link is printed to the server console only** (never returned by the API). In production without SMTP, no link is exposed anywhere. |
| `CLOUDINARY_CLOUD_NAME/API_KEY/API_SECRET` | no | Server-side image uploads. If empty, uploads are disabled: the API answers `503 UPLOADS_NOT_CONFIGURED`, the UI says photos cannot be attached, and no placeholder is ever stored as an "uploaded" image. Partial configuration is rejected at startup. |
| `SERVE_CLIENT`, `TRUST_PROXY` | no | Serve `frontend/dist` from the API (single-service hosting) |
| `TEST_MONGODB_URI` | no | Test database (default `mongodb://127.0.0.1:27017/safebite_test`) |

Frontend (optional) `frontend/.env`: `VITE_API_URL` — only when the API is on a different origin.

## 8. Demo credentials — DEVELOPMENT ONLY
Created by `npm --prefix server run seed`. **Never deploy with these.** The seed script refuses to run when `NODE_ENV=production`.

| Role | Email | Password |
|---|---|---|
| Admin | admin@safebite.demo | Admin@12345 |
| Consumer | consumer@safebite.demo | User@12345 |
| Restaurant (prefix ABC) | restaurant@safebite.demo | Rest@12345 |
| Officer (Zone 1 primary) | officer1@safebite.demo | Officer@12345 |

Other officers: `officer2..4`, `backup1..4`, `central` @safebite.demo (same password). Demo restaurants: ABC, GHI, MNO.
Real administrators: `set ADMIN_EMAIL=you@x.com` / `set ADMIN_PASSWORD=...` then `npm --prefix server run create-admin` (PowerShell: `$env:ADMIN_EMAIL="..."`).

## 9. Tests
```powershell
npm --prefix server test            # business rules, env, auth, workflow, routing, admin, notifications, uploads
npm --prefix frontend test          # rendering smoke tests for every role page (mocked API)
npm --prefix frontend run build     # production build
```
Backend integration tests use a **dedicated database whose name must end in `_test`** (derived from `TEST_MONGODB_URI`, one DB per test file) and drop only that database. If MongoDB is unreachable those suites are reported as **SKIPPED**, not passed. See `docs/TEST-REPORT.md` for results and `docs/TEST-PLAN.md` for the manual browser checklist.

## 10. Production build and deployment
1. Create a MongoDB Atlas (or any MongoDB) database; set `MONGODB_URI`.
2. Generate a fresh `JWT_SECRET`; set `NODE_ENV=production`, `CLIENT_URL=https://your-domain`, `SERVE_CLIENT=true`, `TRUST_PROXY=true` (behind a proxy). Optionally SMTP and Cloudinary variables.
3. `npm --prefix frontend install && npm --prefix frontend run build && npm --prefix server install --omit=dev && npm --prefix server start` — the API serves the React build and Socket.IO from one origin.
4. Create the first admin with `create-admin` (no demo seed).
`render.yaml` is a ready blueprint for Render (set the secret environment variables in the dashboard). **No deployment was performed** — no hosting credentials were available.

## 11. API
Full endpoint list: [`docs/API.md`](docs/API.md).

## 12. Security notes
JWT (HS256, 7 d) with revocation after password change; bcrypt; helmet; CORS allow-list; rate limits on auth; input sanitiser strips `$`/dotted keys; explicit field whitelists; escaped regex search; ObjectId validation; object-level authorisation (403) for complaints; generic login/forgot-password responses; hashed, expiring, single-use reset tokens; 5xx messages hidden in production. The JWT is kept in `localStorage` (simple for a demo); a production system should prefer an httpOnly cookie plus CSRF protection.

## 13. Troubleshooting
| Problem | Fix |
|---|---|
| `SafeBite cannot start… JWT_SECRET` | Generate a secret (§6) and put it in `server/.env` |
| `ECONNREFUSED 127.0.0.1:27017` | Start the *MongoDB* Windows service (`net start MongoDB` in an admin shell) |
| Login works but UI shows network error | Start the API first; check `CLIENT_URL` matches the frontend origin |
| Reset email not arriving | SMTP not configured → read the link in the API terminal (development only) |
| "Image uploads are not configured" | Add the three Cloudinary variables and restart |
| Port in use | Change `PORT` (and the proxy target in `frontend/vite.config.js`) |
| Backend tests show SKIP | MongoDB not running or `TEST_MONGODB_URI` wrong |

## 14. Limitations and future work
* Browser-level (Cloudinary live upload, real SMTP, cross-browser, accessibility audit) checks were **not executed** in the build environment — see `docs/TEST-REPORT.md`.
* Queue dispatch is manual (admin button) and capacity checks are not atomic under heavy concurrency.
* Aging applies only to complaints waiting in the queue.
* Keyword classification is rule-based (no ML); the legacy prototype's category list is preserved.
* JWT in localStorage; no refresh tokens, 2FA or per-IP lockout beyond rate limiting.
* Future: officer calendar/geo routing, SLA escalation emails, ML classifier, audit export, i18n.
