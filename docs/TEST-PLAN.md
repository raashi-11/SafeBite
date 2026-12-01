# Manual browser test plan (Windows) — NOT RUN by the build
Prerequisite: MongoDB running, `npm --prefix server run seed`, API and UI started (README §6).

1. **Consumer** (consumer@safebite.demo): New complaint → choose *Demo Garden Restaurant*, type "I found glass in my soup" → preview shows Foreign-Object / P1 → submit → success card shows routing to FSO-01. Try the manual ID box with `COMP-20260230-ABC1234` → rejected (impossible date). Open the complaint; history shows steps. Bell shows notifications.
2. **Officer** (officer1@safebite.demo): Dashboard shows workload. Open the case → *Record inspection* → save → status becomes In Progress → *Download PDF report* opens a PDF. Update status to Resolved (note required, confirmation shown).
3. **Restaurant** (restaurant@safebite.demo): complaint visible without consumer identity → submit response + corrective action; *My restaurant* edits contact details.
4. **Consumer again**: after Resolved, send feedback (once). Notifications arrive in real time (open two browsers).
5. **Admin** (admin@safebite.demo): Overview charts; Complaints filters/search/pagination (try `.*`); Users deactivate/reactivate; Restaurants add/edit/deactivate; Officers set Unavailable then submit a ABC complaint → backup (FSO-05); make backups unavailable → central fallback; make central unavailable → queue; *Dispatch queue* after re-enabling; Routing add/edit/deactivate/delete; Activity log.
6. **Password reset**: Forgot password → copy the link printed in the API console → set a new password → old password fails.
7. **Responsive/accessibility**: resize to 375 px (sidebar becomes a drawer, tables scroll), Tab through forms, Escape closes dialogs.
8. **Uploads** (only with Cloudinary variables set): attach a PNG on New complaint; without variables the UI states uploads are not configured.
