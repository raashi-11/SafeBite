# SafeBite 2.0 verification

Tested on 2 December 2026 (India time) with Node 24.22.3, MongoDB Community 7.0.24 standalone and a fresh illustrative seed.

| Check | Result | Coverage |
|---|---|---|
| Backend, npm --prefix server test | 113 passed, 0 failed, 0 skipped | Authentication, reset, resource isolation, account provisioning, file validation and local byte retrieval, priorities and overrides, queue ordering, reassignment, review, escalation, administrator management, Socket.IO and PDF download |
| React, npm --prefix frontend test | 25 passed | Role navigation, rendering and guards using mocked API data |
| Production, npm --prefix frontend run build | Passed | Vite production assets served by Express |
| Chromium 131, separate authenticated browser sessions | Passed | Consumer selected a restaurant, entered incident time and uploaded a PNG at 390px. Officer recorded an inspection and requested corrective action at 1280px. Restaurant replied at 820px. Officer resolved the reviewed case and downloaded a PDF. Admin created a region. All four tested pages fit their viewport. |

## Scope

Local evidence storage was exercised with real files. The Cloudinary adapter was substituted for integration tests. Live Cloudinary credentials, external SMTP delivery, multiple API replicas and native Windows execution were outside the verified environment. Browser checks covered the workflow above. Other management operations are covered at the API level.

## Reproduction

Use the Windows setup and seed in the README. Run the backend tests against a dedicated local MongoDB instance and confirm the output contains the database suites, including Socket.IO and uploads. The original test harness skips these suites if MongoDB cannot be reached. Run the frontend tests and production build separately. For the live workflow, use the role sequence under “Illustrative demo accounts” in the README.
