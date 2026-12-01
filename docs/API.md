# SafeBite API reference
Base URL `/api`. JSON bodies. Authenticated routes need `Authorization: Bearer <JWT>`. Errors: `{ "message": "..." }` with 400 validation, 401 unauthenticated, 403 forbidden, 404 not found, 409 conflict, 413 too large, 503 feature not configured. Lists return `{ items, total, page, limit, pages }` (`page`, `limit` ≤ 100).

## Auth (`/auth`)
| Method & path | Access | Notes |
|---|---|---|
| POST `/auth/register` | public | consumer or restaurant only (`restaurantName`, `restaurantPrefix`); 409 duplicate email/prefix; rollback on failure |
| POST `/auth/login` | public | identical 401 for unknown email / wrong password |
| GET `/auth/me` | any | |
| PATCH `/auth/profile` | any | only `name`, `phone` |
| POST `/auth/change-password` | any | revokes older tokens, returns a fresh token |
| POST `/auth/forgot-password` | public | generic response; token hashed, 30 min, single use |
| POST `/auth/reset-password` | public | `{ token, password }` |

## Complaints (`/complaints`)
| Method & path | Access | Notes |
|---|---|---|
| POST `/complaints` | consumer | `{ restaurant, description, urgency?, images?, complaintId? }`; auto ID if omitted |
| GET `/complaints` | all (scoped) | `search, status, category, priority, urgency, restaurant, officer*, unassigned*, from, to, sort(createdAt\|priority\|status\|complaintId\|category), order, page, limit` (*admin) |
| GET `/complaints/:id` | owner consumer / own restaurant / assigned officer / admin | includes inspections, assignment history (staff) |
| PATCH `/complaints/:id/status` | assigned officer, admin | `{ status, note }`; transitions enforced; note required to close |
| POST `/complaints/:id/assign` | admin | `{ officerId, note? }`; history kept |
| PATCH `/complaints/:id/response` | own restaurant | `{ response, correctiveAction?, evidence? }` |
| POST `/complaints/:id/feedback` | owner consumer | once, after Resolved, rating 1–5 |
| POST `/complaints/:id/inspections` | assigned officer, admin | `{ findings, result, recommendations?, evidence?, inspectionDate? }` |
| GET `/complaints/:id/report[?inspectionId=]` | same as detail | PDF download |

## Restaurants (`/restaurants`)
GET `/` (all; consumers see active, public fields) · PATCH `/me` (restaurant: address, city, contactEmail, phone) · POST `/` (admin) · PATCH `/:id` (admin, whitelisted fields; prefix immutable) · POST `/:id/deactivate` · POST `/:id/activate`.

## Admin (`/admin`, admin only)
`GET|POST /users`, `PATCH /users/:id` (active only) · `GET|POST /officers`, `PATCH /officers/:id` · `GET /routing`, `PUT /routing/:prefix`, `PATCH /routing/:prefix/active`, `DELETE /routing/:prefix` · `GET /queue`, `POST /queue/dispatch` · `GET /activity`.

## Other
GET `/stats` (role-scoped) · GET `/notifications`, PATCH `/notifications/:id/read`, PATCH `/notifications/read-all` · GET `/uploads/status`, POST `/uploads?purpose=complaint|inspection|corrective` (multipart `files`, JPEG/PNG/WebP ≤ 5 MB, ≤ 4 files) · POST `/rules/validate`, `/rules/classify` · GET `/health`.

## Socket.IO
Connect with `auth: { token }`. The server joins the socket to the user's private room and emits `notification` events containing the saved notification document.
