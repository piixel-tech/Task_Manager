# CLIENT PANEL REWORK

Goal: the client panel must look and work like the employee panel. Every section that exists on the employee side reuses the SAME components, layout and logic. Only the data is filtered for clients (Option A: client data via `/portal/*`, backend filtering, team routes stay closed).

Do ALL items below. Update CLIENT_SPEC.md to match when done. Don't break the employee or admin side.

---

## 1. Folder structure – same as employee
- Client "Projects/Folders" section works exactly like the employee one: first the **folder (project) list**, open a folder → its **subfolders**, open a subfolder → subfolder page. Same cards, layout, breadcrumbs, sidebar tree.
- Only folders/subfolders visible to the client appear.

## 2. Inside the folder (project level)
- **Requirements** live here only (folder level). Same Requirements panel as employee side.
- NOT inside subfolders, and NOT a separate rail item.

## 3. Inside the subfolder
- **Deliverables**: same deliverables view as employee side (stages, ticks, progress, files, preview, download). Read-only for client.
- **Mid-way changes**: same mid-way changes section as the employee subfolder. Client can view and add a change request (text + files/links). Team (subfolder heads + assignees) get notified. If the employee subfolder has no such section today, tell me before building.
- Work/tasks tab: same as employee subfolder tasks view (client-visible tasks only, read-only).
- No Requirements tab here.
- Remove Deliverables as a separate rail item; update Overview cards, notifications and links to open the subfolder's Deliverables tab.

## 4. Approvals – same as employee Tasks page
- Same layout as the employee **Tasks** page: same list/board views, grouping, filters, cards, task detail panel.
- Approval items appear as tasks; Approve / Reject (reason required) in the detail panel.

## 5. Chats – identical to employee
- 100% same as employee Chats: layout, composer, message menu, reactions, typing, media tab, search, phone view.
- Only limits: client can't create groups, add people, use message → task or scheduled send.
- Audit everything still different and fix it.

## 6. Calendar – same booking calendar as employee
- Same calendar component as employee side, including the **zoomed time grid** added yesterday, same views, colors, Meet links.
- People list: show **all team members (employees + admin) who are added to the client's folder and all its visible subfolders**, with name + avatar, same as employee side.
- Show their bookings on the grid with the person's name, like the employee side. Meetings the client is in: full details. Other meetings: block shown with the person's name and "Booked" (no title, no other attendees).
- Leave/WFH: shown as "Unavailable" with no reason. Free time based on each person's working hours.
- Booking: same booking flow as employee: pick people + free slot → booking with Meet link + Google Calendar invite. Attendees can only be team members of the client's project (backend rejects anyone else, on create and edit). Team members get notified and can decline or suggest another time.

## 7. "Book a meeting" → Calendar
- Remove the separate "Book a meeting" section/page.
- Everywhere a team member is shown to the client (Overview team card, subfolder members, chat profile), add **Book a meeting**: client selects one or more people → opens the **Calendar** with those people pre-selected and their free slots shown.
- Move any pending old meeting requests into the calendar so nothing is lost.

## 8. Header – same as employee
- Same header component as employee side with client-safe items: date/calendar chip (opens Calendar), project switcher, search, notifications bell, chats shortcut, profile menu.
- No daily status, no timer.

## 9. Backend (keep the security)
- Don't open `/status` or team calendar routes to clients.
- New `/portal` endpoints:
  - Team availability for members of the client's visible folder/subfolders: bookings for a date range with person name, start, end; title/attendees only if the client is in it; leave/WFH as "Unavailable" without reason.
  - Client bookings with attendees limited to project team members.
  - Mid-way change requests for subfolders.
- Tests: client never receives others' meeting titles/attendees or leave reasons; hidden folders/subfolders/tasks never returned; team routes still 403 for clients.

## 10. Done means
For each item: a client page and the matching employee page look the same side by side (desktop + phone), and the client sees only what this file allows. At the end, give me one test list covering all 10 items.