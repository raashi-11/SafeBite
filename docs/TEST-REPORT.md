# SafeBite 2.0 — Test report

Executed in the build environment on 2026-11-28 (Linux, Node 22.23, MongoDB 8.3.7 running as a single-node replica set, jsdom for frontend). Only results actually produced are listed.

## Executed — PASSED
| Suite | Command | Tests | Result |
|---|---|---|---|
| Business rules (ID DFA/regex/date, classification, priority, SLA, aging, regex escaping) | `npm --prefix server test` (`rules.test.js`) | 11 | 11 passed |
| Environment validation (no JWT fallback, weak/placeholder secrets, partial SMTP/Cloudinary) | `env.test.js` | 5 | 5 passed |
| Authentication (register, duplicates, rollback, login, JWT missing/invalid/expired/alg=none/orphan, profile role-lock, change/forgot/reset password) | `auth.test.js` | 16 | 16 passed |
| Complaint workflow, role isolation, search/filter/sort/pagination, malicious search & NoSQL operators, status transitions, restaurant response, inspections, feedback, PDF authorisation, manual assignment | `complaints.test.js` | 29 | 29 passed |
| Routing: primary/backup/central fallback/queue, capacity, priority + FIFO, 24 h aging, rule changes never reassign, rule validation/deactivate/delete | `routing.test.js` | 19 | 19 passed |
| Admin: users, officers, restaurants (whitelist, safe deactivation), activity log, role-scoped stats, 401/403 authorisation matrix, malformed JSON | `admin.test.js` | 17 | 17 passed |
| Notifications: persistence, per-user isolation, mark read/all, real Socket.IO delivery and rejection of bad tokens | `notifications.test.js` | 6 | 6 passed |
| Uploads: Cloudinary-not-configured behaviour, signature/type/size/count validation, trusted-URL enforcement (uploader mocked) | `uploads.test.js` | 6 | 6 passed |
| **Backend total** | `npm --prefix server test` | **109** | **109 passed, 0 failed, 0 skipped** |
| Frontend render smoke tests (all pages for all four roles, nav links, route guarding; API mocked) | `npm --prefix frontend test` | 25 | 25 passed |
| Frontend production build | `npm --prefix frontend run build` | — | succeeded |

Additional manual checks executed: server refuses to start with a placeholder `JWT_SECRET`; `seed.js` ran against a fresh database; live HTTP flow against the running server (login for 3 roles → complaint creation routed to primary officer FSO-01 → role-scoped stats → forgot-password prints the link only on the server console and returns a generic body → invalid id returns 400); a generated PDF report was rendered to an image and visually inspected.

When MongoDB is unreachable the DB-backed suites report **SKIP** (verified by simulating an unreachable database: 18 non-DB tests ran and 6 suites were skipped).

## NOT RUN (cannot be verified in the build environment)
* Real-browser end-to-end and visual testing (layout at desktop/tablet/mobile widths, keyboard-only navigation, screen-reader/accessibility audit, Chart.js rendering — charts were mocked in jsdom).
* Live Cloudinary upload (no credentials; the upload endpoint, validation and URL trust rules are tested with a mock uploader).
* Live SMTP delivery (no credentials; the reset flow is tested through the mailer outbox and the dev console path).
* Windows execution and a standalone (non-replica-set) MongoDB 27017 instance — the code uses no transactions, so it should behave identically, but it was not run that way.
* Load/concurrency testing; `npm audit`; ESLint (no linter is configured in this project).
* Deployment to a hosting provider.

## Audit findings → resolution
| # | Original finding | Resolution |
|---|---|---|
| 1 | JWT fallback secret | Removed; `getJwtSecret()` throws, server exits at startup (tests) |
| 2 | Orphan records on restaurant registration | Duplicate-prefix pre-check, unique index, and rollback of user/restaurant on failure (tested with an injected failure) |
| 3 | Unescaped regex search | `escapeRegex`, max length 100, operator-key sanitiser (tests with `.*`, `(a+)+$`, `[`, `$regex`) |
| 4 | Restaurant update mass assignment | Explicit whitelists (admin vs owner); prefix/owner/active immutable via PATCH (tested) |
| 5 | No restaurant delete/deactivate | `POST /restaurants/:id/deactivate|activate` (no deletion); UI with confirmation |
| 6 | No forgot/reset password | Hashed, 30-min, single-use tokens; SMTP via env; dev console fallback; sessions revoked on change |
| 7 | No Cloudinary uploads | Server-side signed uploads, type/signature/size validation, trusted-URL enforcement, honest 503 when unconfigured |
| 8 | No PDF reports | `GET /complaints/:id/report`, authorised parties only |
| 9 | Only 6 rule tests | 109 backend tests incl. API, DB, authorisation, workflow; 25 frontend tests |
| 10 | Logic concentrated in `server.js` | Split into config / middleware / routes / services / utils / `app.js` factory |
