# SafeBite API reference
Base URL `/api`. JSON bodies. Authenticated routes need `Authorization: Bearer <JWT>`. Errors: `{ "message": "..." }` with 400 validation, 401 unauthenticated, 403 forbidden, 404 not found, 409 conflict, 413 too large, 503 feature not configured. Lists return `{ items, total, page, limit, pages }` (`page`, `limit` ≤ 100).

## Auth (`/auth`)
| Method & path | Access | Notes |
|---|---|---|
| POST `/auth/register` | public | consumer only, with name, email and password. Duplicate emails return 409 |
| POST `/auth/login` | public | identical 401 for unknown email / wrong password |
| GET `/auth/me` | any | |
| PATCH `/auth/profile` | any | only `name`, `phone` |
| POST `/auth/change-password` | any | revokes older tokens, returns a fresh token |
| POST `/auth/forgot-password` | public | generic response; token hashed, 30 min, single use |
| POST `/auth/reset-password` | public | `{ token, password }` |

## Complaints (`/complaints`)
| Method & path | Access | Notes |
|---|---|---|
| POST `/complaints` | consumer | `{ restaurant, description, incidentAt, suggestedCategory?, urgency?, images?, complaintId? }`; auto ID if omitted |
| GET `/complaints` | all (scoped) | `search, status, category, priority, urgency, restaurant, officer*, unassigned*, from, to, sort(createdAt\|priority\|status\|complaintId\|category), order, page, limit` (*admin) |
| GET `/complaints/:id` | owner consumer / own restaurant / assigned officer / admin | includes inspections, assignment history (staff) |
| PATCH `/complaints/:id/status` | assigned officer, admin | `{ status, note }`; transitions enforced; reason required to close, escalate or request a response. Resolution requires an inspection |
| POST `/complaints/:id/notes` | assigned officer, admin | Investigation note in complaint history, 5–1000 characters |
| PATCH `/complaints/:id/priority` | assigned officer, admin | Integer priority 1–4 and a mandatory reason. Records previous and new priority, actor and time. |
| POST `/complaints/:id/assign` | admin | `{ officerId, note }`; history kept |
| PATCH `/complaints/:id/response` | own restaurant | `{ response, correctiveAction?, evidence? }` |
| POST `/complaints/:id/feedback` | owner consumer | once, after Resolved, rating 1–5 |
| POST `/complaints/:id/inspections` | assigned officer, admin | `{ findings, result, recommendations?, evidence?, inspectionDate? }` |
| GET `/complaints/:id/report[?inspectionId=]` | same as detail | PDF download |

## Restaurants (`/restaurants`)
GET `/` (all; consumers see active, public fields) · PATCH `/me` (restaurant: address, city, contactEmail, phone) · POST `/` (admin) · PATCH `/:id` (admin, whitelisted fields; prefix immutable) · POST `/:id/deactivate` · POST `/:id/activate`.

## Admin (`/admin`, admin only)
`GET|POST /users`, `PATCH /users/:id` (active only) · `GET|POST /officers`, `PATCH /officers/:id` · `GET /routing`, `PUT /routing/:prefix`, `PATCH /routing/:prefix/active`, `DELETE /routing/:prefix` · `GET /queue`, `POST /queue/dispatch` · `GET /activity`.

## Other
GET `/stats` (role-scoped) · GET `/notifications`, PATCH `/notifications/:id/read`, PATCH `/notifications/read-all` · GET `/uploads/status`, POST `/uploads?purpose=complaint|inspection|corrective` (multipart `files`, JPEG/PNG/WebP ≤ 5 MB, ≤ 5 files) · POST `/rules/validate`, `/rules/classify` · GET `/health`.

## Socket.IO
Connect with `auth: { token }`. The server joins the socket to the user's private room and emits `notification` events containing the saved notification document.

## Provisioning, regions and evidence

- `POST /restaurants` requires the restaurant name and prefix plus managerName, managerEmail and managerPassword. For an existing restaurant without an owner, use `POST /restaurants/:id/account` with name, email and password. Both operations require an administrator.
- `GET /admin/regions` lists configured districts and suggested Karnataka regions. Create one with `POST /admin/regions` and a name. Update its active flag with `PATCH /admin/regions/:id`. Deactivating a region affects subsequent routing decisions.
- `POST /admin/users/:id/notifications` accepts a title and message for that active recipient.
- Upload first and pass the returned URL in the matching complaint, response or inspection payload. New images use `GET /uploads/files/:id` with a bearer token, including Cloudinary-backed images. A file starts private to its uploader and administrators. After attachment, the associated complaint grants read access.
- An officer can request corrective action from In Progress. A restaurant response advances Awaiting Restaurant Response to Under Review. From review, the officer may request more work, resolve after inspection, or escalate with a reason. Admins can return an escalated case to investigation. Information Requested and Rejected remain available for existing workflows.
