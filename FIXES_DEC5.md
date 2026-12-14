# FIXES – 5 Dec 2026

Fix list for the Task Manager. Work batch by batch (A → F). Rules for every batch:
- Never remove features or sections unless an item below says so. UI changes = visual only unless stated.
- Same look everywhere (lavender & charcoal, glass cards, pill rail). Check desktop AND phone view.
- Find the ROOT cause, not a patch. If you find a related bug while fixing, fix it and list it at the end.
- After each batch, give me a short list: what was wrong, what you changed, how I test it.
- Screenshots are in `docs/bugs/` (img1–img5).

---

## Batch A – Chat crash and chat bugs

**A1. Floating chat crash (#17)**
Clicking any chat from the floating chat button crashes the app: `TypeError: destroy is not a function` (in commitHookEffectListUnmount). Cause is a `useEffect` that returns something that is not a function (e.g. an `async` effect returning a Promise, or returning `socket.off(...)` / an unsubscribe result that isn't a function). Search ALL components for effects with bad cleanups and fix every one, not only the floating chat.
- Add a global `errorElement` / ErrorBoundary on the router with a friendly in-app error card (same UI style, "Something went wrong" + Reload + Go home), so users never see the raw React Router error page.
- Change the floating chat button icon AND the Chats icon in the left rail to a proper chat icon (speech-bubble style, same icon set as the rest of the rail).

**A2. Quick reactions don't work (#18)**
The emoji row (👍 ❤️ 😂 😮 🙏 🎉) in the message menu does nothing. Clicking one must add/toggle my reaction, show it under the message instantly, sync to everyone via socket, and close the menu.

**A3. Typing indicator in groups (#19)**
Groups show "someone is typing" without who. Show avatar + name: "Riya is typing…", "Riya and Aman are typing…", "Riya and 2 others are typing…". DMs keep the simple version.

**A4. Message menu position (#21, img4, img5)**
The message action menu (reactions + Reply, Select, Copy, Star, Forward, Create task, Pin, Delete) opens below the message and gets cut off by the composer / screen bottom. Fix:
- Render in a portal, auto-flip up when there's no room below, always stay fully inside the viewport, scroll inside if needed.
- Anchor next to the message bubble (left side for my messages, right side for others).
- Same fix for the edit message menu and every other dropdown in chat.

**A5. Duplicate messages in chat overview (#23)**
After sending a message, the chat overview/list shows it twice. After editing, it also shows twice (edit is treated as a new message). Fix dedupe: optimistic message + socket echo must merge by temp/client id; edit must update the existing message in place everywhere (chat, list preview, floating chat, search).

**A6. Blank lines disappear (#10)**
In chats, asset descriptions, task descriptions, comments, requirements: empty lines / one-line gaps typed by the user are lost after saving. Preserve line breaks and empty lines everywhere text is shown (rich text keeps empty paragraphs; plain text uses `white-space: pre-wrap`). Check the sanitizer isn't stripping them.

---

## Batch B – UI breaking

**B1. Admin calendar layout (#1, img1)**
- The active left-rail item pill (e.g. Calendar, Chats) sticks out of the rail with odd notch corners. Make the active state sit cleanly inside the rail on every page.
- The calendar page overflows to the right: month grid and "Book a slot" panel are cut off. Make the layout fit the screen at common widths (1280, 1440, 1920) and stack nicely on smaller screens/phone.

**B2. Success popup (#2, img2)**
The "Changes saved" popup (and every success/confirm modal) has its top icon cut off by the modal edge. Fix the shared modal component so the icon sits fully inside with proper padding.

**B3. Leave request – half day options (#3, img3)**
In the Length switch, "First half (11:00 AM – 3:00 PM)" and "Second half (3:00 PM – 7:00 PM)" overflow the pill. Show only Full day / First half / Second half in the switch, and show the selected half's time as small text under the switch. Times come from Settings > Workspace working hours (don't hard-code).

---

## Batch C – Leave, status and calendar

**C1. Approved leave / WFH must set the status (#4, #5, #22)**
Right now approved leave shows on the calendar, but the dashboard "Today overview" says "Status not set", the user is still asked to set status, and approved WFH doesn't show on the calendar at all.
- Approved Leave → status Leave for those dates. Approved half-day leave → Half day. Approved WFH → WFH. Applied automatically, one source of truth used by calendar, dashboard Today overview, Team Attendance, Working now, monthly report.
- On those days the user is NOT asked to set status, and gets no status-reminder popup or email.
- On full-day leave the user can't change the status. On WFH/half-day they can still change it.
- If an approved request is cancelled or rejected later, remove the auto status (unless the user set one manually).

**C2. Personal working hours (#24)**
Each employee and admin can set their own working hours in Settings (per weekday, start + end, day off toggle). Default = workspace hours.
- Calendar shows each person's free/busy using their hours + bookings + leave.
- "Book a slot" only offers times inside the person's working hours and not already booked.
- Half-day times for leave use the person's hours.

---

## Batch D – Tasks

**D1. "Working on now" (#6)**
On the tasks page, add a small section at the top showing the task my timer is running on (task name, project/subfolder, live time, pause/stop, open). If no timer: "Not working on anything", plus my last task with a Resume button.

**D2. Make the task page clear across many clients (#7)**
With many clients it's confusing which client's tasks are left or in progress. Improve UX only, no change to how tasks work:
- Default view grouped by project/client: one collapsible group per project with logo/initial, counts (To do · In progress · Waiting approval · Done) and a small progress bar.
- A client/project chip row at the top with counts so I can jump to one client in one click.
- Inside a group, sort by status, then due date. Overdue and due-today items are clearly marked.
- Keep existing filters; also allow "Group by: Project / Status / Due date". Remember my choice.

**D3. Assignee wording (#9)**
In task detail, "Assignee" and "Assigned by" are confusing. Rename to **Assigned to** and **Given by**, both with avatar + name, shown side by side.

**D4. Remove progress bar (#11)**
Remove the progress bar and % from the task detail page.

**D5. "Hide from client" default ON (#16)**
New tasks have "Hide from client" ON by default. When a task is sent to a client for approval, it automatically becomes visible to that client. Update CLIENT_SPEC.md section 1 and 13 (tasks `client_visible` default false) to match.

**D6. Multiple assignees – separate time (#20)**
Bug: with 2+ assignees, the time tracked is shared. If one starts the timer and another starts later, the second sees the first person's time. Fix:
- Timers and time logs are per user per task. Each assignee's timer is independent.
- Task detail: one section per assignee (avatar, name, their status: working now / paused / not started, their total time, their time log), plus one **Total** section summing all assignees.
- Monthly report and Working now use each user's own time.
- Fix existing wrong logs if possible; if they can't be split, leave them and tell me.

**D7. Remove mid-way changes, clean comments (#25)**
In task detail, remove the whole "Mid-way changes" card. Before removing, move any existing mid-way change entries into the task's comments (as normal comments with original author + date) so nothing is lost. Show Comments as a clean thread under the task details (not inside a card): avatar, name, time, text, attachments, @mentions, edit/delete own.

---

## Batch E – Assets and files

**E1. Slow open / download (#8)**
Opening any attached or uploaded file (docs, images, PDFs, assets everywhere) takes too long, and Download reacts late. Find the cause (e.g. backend proxying/streaming the whole file, base64, no caching). Fix:
- Open = open instantly in a new tab or the preview panel, using a direct/signed URL.
- Download = starts immediately with the correct filename (Content-Disposition: attachment).
- Show a loading state on the button the moment it's clicked.
- Use thumbnails for previews, lazy-load lists.

**E2. One asset dump only (#12)**
There's an asset dump in both the project folder and the subfolder. Remove it from the subfolder. Move existing subfolder assets into the project's asset dump, tagged with the subfolder name so nothing is lost. The project dump can be filtered by subfolder.

**E3. Preview + no tags (#13, #14)**
- Asset dump shows a preview for every item: image thumbnail, PDF first page, video poster frame, Google Docs/Sheets/Slides icon, link preview (title + favicon/image).
- Click opens a preview panel with Download / Open.
- Remove the Tags field from asset edit and from links.

**E4. Add from Google Drive (#15)**
In the asset dump, add "Add from Google Drive" (Google Picker) using the user's existing Google connection: pick Docs, Sheets, Slides, or any Drive file. Store it as a linked item with name, type icon, thumbnail and an Open-in-Google button. If the user isn't connected to Google, show the "Connect to Google" button.

**E5. Essentials link title optional (#26)**
Under Subfolder > Essentials, the link title says optional but saving fails without it. Make it truly optional on frontend AND backend. If empty, use the page title if we can fetch it, else the domain name.

---

## Batch F – Login and accounts

**F1. 2FA (#27)**
Add two-factor login with an authenticator app (Google Authenticator / Microsoft Authenticator, TOTP):
- Settings > Security: turn on 2FA (scan QR, enter code to confirm), show 10 backup codes once (download/copy), turn off (needs password + code).
- Login: after password, ask for 6-digit code or backup code. "Trust this device for 30 days" checkbox.
- Admin: Settings > Workspace option to require 2FA for everyone (users without it are taken to setup after login). Admin can reset 2FA for a user who lost their phone.
- Works for clients too. Rate-limit code attempts.

**F2. External emails and Google connect (#28)**
Users invited with an email outside our Google Workspace domain (clients, freelancers, personal Gmail) can't connect Google because our OAuth app is Internal ("domain blocks the connection"). Fix:
- If the user's email domain is not the company's Workspace domain, hide "Connect to Google" and the Google card in Connected Apps, with a short note: "Google connect is available for company accounts."
- Those users still receive Calendar/Meet invites as guests by email.
- Make sure the invite flow for external emails itself works end to end (invite → set password → login) and nothing breaks for users without Google connected.
