# CLIENT SIDE SPEC

Client portal for the Task Manager. Read with SPEC.md. Build phase by phase (C1–C6). Never remove or break existing features; same UI as admin/employee (lavender & charcoal, glass cards, pill rail, palettes, phone view).

## 0. Core rules
- Role `client`. Not part of Piixel/Unwork (no company). Has `client_company` text field.
- Clients are invited per PROJECT. They see only projects they're invited to + that project's client-visible subfolders.
- One client can be in many projects (project switcher). A project can have many clients.
- Clients mostly read. They can: approve or ask for rework, add requirements, comment, chat, request meetings, download files. They cannot create/edit tasks, subfolders, deliverables, chats groups.
- ALL privacy rules (section 10) enforced in the BACKEND, not only hidden in UI.

## 1. Access & invites (C1)
- Who invites: admin + heads of any subfolder in that project.
- Project > **Clients** tab: Invite client (name, email, client company) → creates invite link valid 7 days → Copy link + WhatsApp share (email invite later in email phase).
- Client opens link → sets password (or logs in if account exists) → project added to their switcher → lands on Overview.
- Clients tab list: name, email, company, invited by, joined, last active, status (Invited / Active / Removed). Actions: resend link, revoke invite, remove client.
- Remove = access blocked immediately; their messages/approvals/requirements stay in history.
- Login: same login page, email + password. Role client → client portal. Team routes return 403 for clients.
- **Subfolder** setting: `client_visible` (default true), toggled by admin + that subfolder's heads ("Hide from client").
- **Task** setting: `client_visible` (default true), "Hide from client" toggle.
- Hidden subfolders/tasks never appear for clients anywhere (lists, counts, calendar, search, activity).
- Admin > **Clients** page: all client users, their projects, last active, remove access.

## 2. Layout (C1)
- Thin pill rail, same as team. Project switcher at top (only if >1 project).
- Rail order: Overview, Approvals (badge: waiting count), Chats (unread), Work, Calendar, Folders, Profile/Settings. Overflow under "More" holds Inbox. Requirements, Deliverables and "Book a meeting" are NOT rail items: Requirements live on the project folder, Deliverables inside a subfolder, booking on the Calendar.
- Header (same component as the team's, client-safe items only): date chip (opens Calendar), project switcher (only if >1 project), search, notifications bell, calendar icon, chats shortcut (unread badge), profile menu. No daily status, no timer, no focus mode.
- Every section: subfolder filter chips ("All subfolders" + one per visible subfolder).
- Bell + popups: same notification system (All / Mentions / Approvals).
- Profile: name, photo, company name, phone (optional), password, notification settings, appearance palettes.
- Project team shown as name + photo only. "Head" tag only inside the subfolder they head.

## 3. Overview (C2)
- Greeting "Good morning, {first name}" + project name.
- KPI cards: Waiting for your approval (→ Approvals), In progress, Completed (this month + total), Pending.
- Bento cards: Project progress (% client-visible tasks completed + bar per subfolder); Needs your action (top 3 oldest approvals); Recent deliverables (last 5, preview + download); Coming up (next 3 calendar items); Latest messages (unread chats); Your requirements (counts by status); Project team (who to contact); Recent activity (client-safe events only).

## 4. Subfolders (C2)
- Folder structure is the team's: **Folders** (the projects the client is on, `/client/projects`) → open one → its **subfolders** and its **Requirements** tab (`/client/projects/:id`) → open a subfolder (`/client/projects/:id/subfolders/:sid`). Only visible projects and subfolders appear.
- Card per visible subfolder: name, head(s), progress %, Pending/In progress/Completed counts, waiting approvals, next deadline, last update.
- Subfolder page tabs: Work (read-only, client-visible tasks), Approvals (the same board as the Approvals page, answered in place), Deliverables (read-only: stages, ticks, files, preview, download), **Mid-way changes**. No Requirements tab here, no checklist, no "working now". "Book a meeting" next to the subfolder head opens the Calendar with them picked.
- **Mid-way changes (client)**: the client sees only their own requests (plus the team's replies) and can post a new one (text, files, links). The subfolder's heads and members are notified. They cannot tick off, delete, reply, react or see the team's own entries. Routes: `GET/POST /portal/subfolders/{id}/changes`.

## 5. Work (C2)
- Board (3 columns). Read-only.
  - Pending = created, not started.
  - In progress = started, waiting head review, sent for rework & being fixed, waiting client/admin approval ("Waiting for you" badge if theirs).
  - Completed = approved by every approver, or marked done.
- Card: name, subfolder, assignee (name+photo), due date, status badge, last update.
- Detail: description, due date, current version, approval history, deliverables, related requirements.
- Show due dates; NO "Overdue" label for clients.
- Filters: subfolder, assignee, due this week.
- Hidden: time tracked, timer, checklist, mid-way changes box, internal head feedback, internal comments.

## 6. Approvals (C3)
### Employee submit dialog — 2 options
1. **Send to my approver (head)** — existing flow, pick a head of the subfolder.
2. **Send to admin and/or client** — tick Admin, Client or both. If Client: pick client user(s) of the project (default all). Client checkbox only if project has clients.
- Head review gets: **Approve**, **Approve and send to client** (opens client picker), **Reject** (existing).
- Employee sending straight to client is allowed; the subfolder's heads get notified.
### Rules
- Admin + client both selected → ALL must approve. Any rework → back to employee.
- Several client users selected → ANY ONE client approval counts for the client side.
- Rework needs a reason (+ optional attachments). Approve: just a confirmation, no comment box.
- Resubmit after rework → next version (v2, v3…) to same approvers.
- Reminder every 24h to pending client approvers, no escalation.
- Task → Completed when every approver has approved.
- Approval cards posted in chat (8b) and the Approvals page are the SAME record.
### Client Approvals page
- Laid out like the team's Tasks page: stat cards, **Board** (Waiting for you / Approved / Rework, plus Withdrawn when there is one), the same task rows (read-only), subfolder filter + search. Oldest waiting first.
- One card per piece of work: only the newest version is on the board, earlier ones are its history.
- Approved work has **Send for rework** (reason required) until a newer version is submitted; the task goes back to In progress and the team cannot undo it.
- Click a row: the detail opens with the approval's card (and the Approve / Rework buttons only while it waits).
- Detail panel: task name, subfolder, submitted by, date, approve-by, version + history of earlier versions & feedback, employee note, files/links with preview (image/video/PDF) + download, other approvers' status, Approve / Rework buttons.
### Team side
- Task badges: Waiting for head / Waiting for client / Waiting for admin / Client approved / Client rework (+ reason).

## 7. Requirements (C4)
- Per project, optional subfolder tag (else "General").
- Permissions:
  - Client: add, edit/delete own, comment.
  - Head (of tagged subfolder): add, edit/delete own, change status, comment, convert to task.
  - Admin: everything.
  - Employee: view (subfolders they're in) + comment.
- Item: title, rich-text description, attachments (any file), multiple URLs, priority (Low/Normal/Urgent), status New → Acknowledged → In progress → Done / Not doing (reason required), added by + date, linked tasks, comment thread.
- List with filters (status, subfolder, priority, added by) + search. Soft delete → "Archived" filter for admin.
- Requirements live on the **project folder** only (a tab next to Subfolders), for the client and the team alike. Not in a subfolder, not a rail item. Links and notifications open `?tab=requirements`.

## 8. Deliverables (C5)
- Lives inside the subfolder (Deliverables tab), not in the rail. Links and notifications open `/client/projects/:id/subfolders/:sid?tab=deliverables&month=…&item=…`.
- Existing deliverables, read-only for client: name, subfolder, stages with ticks, current stage.
- The team no longer sets expected dates or uploads final files here; ones saved earlier still show. Final files: preview, download, open link, version history. Filters: subfolder, In progress / Delivered. "New" badge since last visit.

## 9. Calendar (C5)
- Same layout, month widget and phone behaviour as the team calendar (shared `MiniMonth`, `DayTimeline`). Shows booked meetings only (with the Meet link). No task due dates, deliverable dates or approve-by dates.
- **Team on the calendar**: all team members of the client's project (name + avatar). Each person's day comes from `GET /portal/team-availability` (max 14 days): working hours as free time; meetings of others show as the person's name + "Booked" (start and end only, no title, no guests); leave, WFH, half days, breaks and days off show as "Unavailable" with no reason. Full details only for meetings the client is in.
- **Zoomed day grid**: "Open the day" opens the same full-screen timeline the team uses, for the picked people.
- **Booking** (replaces the old Book a meeting page and `/client/meetings`, which redirects here): pick one or more people (or arrive from a "Book a meeting" button next to a team member, `?people=id,id`), see the times when all of them are free, pick a slot, add title and note → booking with Meet link and Google invite. The first person hosts, the rest are guests. Backend: guests must be team members of the client's project, by id (create and edit); anyone else is rejected with 403.
- **No answering**: a meeting a client books is confirmed at once. Each invited team member is notified, and the team calendar shows no accept / decline / suggest buttons on it.
- The old meeting-request flow (propose times, accept or suggest) is no longer shown on either calendar.
- Never: daily status, leave/WFH reasons, others' meeting titles or guests, celebrations.

## 10. Chats (C6)
- Client sees only chats of selected project they're members of. Full existing chat features (rich text, files, voice, replies, @mentions, search, media tab).
- Same workspace component and page heading as the team chat. Client can DM people in their project team. Cannot create groups, add people, use message→task or scheduled send. (Also hidden because they depend on the team side: Start Meet, the subfolder shortcut, Request approval.) Team members in a chat have "Book a meeting", which opens the Calendar with them picked.
- The team adds clients to a group (New chat, or Group info > Add people; a client then reads the whole history) and starts one-to-one chats with them. Admins: any project's client; others: clients of projects they are on.
- Team chat list shows "Client" tag on chats with a client. Client's messages show client company under name.
- Sockets must enforce membership.

## 11. Never visible to clients (enforce in backend)
Other projects/clients; hidden subfolders/tasks; daily status, attendance, leave/WFH, Team Attendance; timers, time tracked, working now, Monthly Reports; office board; celebrations; internal chats; internal head reviews/reasons; checklist; the team's own mid-way changes (a client sees only their own); team outside their project; team emails/phones; admin areas (Team, Settings > Workspace, other integrations).

**Google for clients:** Settings > Connected apps lets a client connect their own Google for **Drive, Docs and Sheets only** (never their calendar), using the keys of their project's company. Every attach menu then offers them the same Google options as the team.

## 12. Notifications
| Event | To | In-app | Email (later, email phase) |
|---|---|---|---|
| New approval waiting | selected clients | important sound | yes |
| Approval waiting 24h reminder | selected clients | yes | yes |
| @mention | client | important sound | yes |
| New message | client | batched | no |
| Deliverable uploaded/delivered | project clients | yes | no |
| Requirement status/comment | creator | yes | no |
| Meeting request answered | client | yes | via Google Calendar |
| Client approved/rework | employee + head (+admin if selected) | important sound | no |
| New requirement | admin + heads of subfolder | yes | no |
| Employee sent directly to client | heads of subfolder | yes | no |

## 13. Data
- users: role `client`, `client_company`.
- project_clients: project_id, user_id, invited_by, joined_at, status (invited/active/removed).
- client_invites: token, project_id, email, name, client_company, invited_by, expires_at, used_at.
- subfolders.client_visible, tasks.client_visible (bool, default true).
- submissions: route (head/external), version, approve_by, approvers[{user_id, type head/admin/client, status, comment/reason, attachments, decided_at}].
- requirements: project_id, subfolder_id, title, body, attachments, links, priority, status, not_doing_reason, created_by, linked_task_ids, comments, deleted_at.
- meeting_requests: project_id, client_id, slots, note, status, booking_id.
- activity: client_visible flag.
- One permission helper `can_client_access(user, project, subfolder, task)` used by every client endpoint + chat sockets. Client responses never include timer/checklist/internal review fields.