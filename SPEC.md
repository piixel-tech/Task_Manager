# Task Manager — Build Spec

In-house tool for ~15 people across two companies (Piixel, Unwork). Each user belongs to one company.

## Stack
- Frontend: existing React + Vite + TS app at repo root (`src/`). Keep its UI design.
- Backend: `backend/` — FastAPI, Motor + Beanie, MongoDB Atlas. All routes under `/api/v1`.
- Already built (Phase 1): JWT auth (`/auth/login|refresh|me`), users + companies, file service (`/files`, `/files/link`, `/files/{id}/download`), notifications (`notify()` service, `/notifications`, WebSocket `/ws`), React auth, bell, toasts, `useConfirm()`.

## Working rules (every phase)
- Build each feature end-to-end: model → router → React screen wired to the real API. No mock data left.
- Every create/edit/delete: confirm dialog before (`useConfirm()`), success toast after, and `notify()` to everyone affected (live popup via WebSocket).
- Permission checks live in one helper: `can(user, action, subfolder)` in `backend/app/core/permissions.py`.
- Write pytest tests for each new router (use a separate test DB) and run them before finishing.
- Never return `password_hash`. Never commit `.env`.

## Roles
- Account roles: `admin`, `employee`, `client`.
- "Head" is NOT an account role. It is per subfolder (`subfolder.head_ids`). No company-wide head.

| Action | Admin | Head (own subfolder) | Employee | Client |
|---|---|---|---|---|
| Create/delete projects | Yes | No | No | No |
| Create first subfolder + appoint head | Yes | No | No | No |
| Create new subfolder in a project | Yes | Yes, if head of any subfolder in that project | No | No |
| Edit subfolder (name, members, heads) | Any | Only where head | No | No |
| See / open a subfolder | Any | Own subfolders; others only when shared (Phase 20) | Own subfolders; others only when shared (Phase 20) | No (portal only) |
| Change a subfolder's visibility (private / view only / open) | Any | Only where head | No | No |
| Add members / invite clients to groups | Yes | Yes | No | No |
| Assign tasks | Anyone | Members and other heads of their subfolder | Only themselves | No |
| Approve / request changes on tasks | Yes | Yes, when picked as approver | No | No |
| Create/edit deliverables | Yes | Yes | No | View only |
| Checklist add/tick/attach | Yes | Yes | Yes | No |
| Set daily status | Yes | Yes | Yes | No |
| View calendars + book slots | Yes | Yes | Yes | Book their project team only |
| Office board post | Yes | Yes | Yes | No |
| Chats | Only groups they're in | Groups they're in | Groups they're in | Invited groups |

## Projects → Subfolders
- All work (tasks, checklist, deliverables, chat group, members) lives in a subfolder, one level under a project.
- Admin creates project + first subfolder + appoints head(s).
- A head of any subfolder in a project can create sibling subfolders and appoint heads (may appoint themselves).
- Creating a subfolder gives no edit rights; only appointed heads (and admin) can edit it.
- Show a "Head" badge wherever a user is head.

## Features
- **Daily status** (replaces punch in/out — remove all punch/break/worked-hours UI and data): first login each day shows popup: present / wfh / half_day / leave. Changeable same day. Visible to everyone: dashboard "Today overview", profiles, calendars.
- **Calendar + booking:** anyone can open anyone's calendar from their profile. Shows daily status, task due dates, bookings. Employees (and later clients) book free slots on an employee's calendar; booked slots show busy to all. No overlapping bookings for the host.
- **Tasks:** create form = project → subfolder (filtered) → title, description (REQUIRED), assignee, due date, priority, assets (multiple files and/or URLs via file service, shown at top of task). Progress bar 0–100 (assignee sets; 100 on approval). Per-task timer start/stop. Reminder notification daily starting 2 days before due date until submitted.
- **Submission + review:** submit form = note, optional files, approver dropdown (heads of that subfolder). Head approves or requests changes with comments. Employee sees "Changes requested" section with all rounds, then resubmits. Admin can see all.
- **Checklist (per subfolder):** any member adds items, attaches files or URLs, edits/deletes their own; record who/when. No tick/done checkbox.
- **Deliverables (per subfolder, per month YYYY-MM):** head sets counts by type (e.g. 12 reels, 8 creatives), can add more, delete individual items, or remove a whole type. Each item moves through the subfolder's stages (see Phase 14: editable; a new subfolder starts with Shooted → Editing → Reel → Posted, and subfolders made before that keep writing → shoot pending → shoot → editing → waiting approval → approved → posted until their stages are edited). The last stage is the finish line (done). Each item shows a stepper: completed stages with a green tick, current stage highlighted, remaining stages grey. Summary per type: done vs remaining. Visible in client portal.
- **Employees list (admin):** every column sortable (name, email, role, company, status, joined) plus search.
- **Office board:** anyone posts office issues/notices (coffee finished, AC broken). Highlighted card on everyone's dashboard, category emoji, reactions, seen-by count, resolved flag, history kept.
- **Chat:** WhatsApp-like groups (sent/delivered/seen ticks, seen-by, files, voice notes, forward, reactions, delete for me/everyone). Anyone creates groups. Clients join via invite link. Client approvals in chat: custom button labels, reject needs reason, reminder every 24h until answered.
- **Client portal:** chat groups, pending approvals, deliverables tracker, requirements list, book team slots.
- **Client requirements (per project):** a running record of what the client asked for. Client, admin and heads of any subfolder in that project can add a requirement: title, written details and/or attachments (any file: doc, pdf, excel, image, plus URLs via file service), optional subfolder tag. Project members can view. Author can edit their own; every edit keeps history. Only admin can delete. Shows author, role badge (Client/Head/Admin) and date; newest first, search + filter by subfolder. Visible in both client portal and the project page. New requirement → notify project heads and admin.
- **Emails (last):** via the Gmail API (see the Emails section below) — task assigned, approval waiting, changes requested, client tagged, client approval pending, daily status reminder (see Daily status reminder email).

## Phase 10 — Upgrades (better than ClickUp + Slack)

### 10a Chat upgrades
- **Rich composer** (one shared React component, TipTap): bold, italic, underline, strike, link, numbered/bullet list, quote, inline code, code block, emoji picker, @mention, attach (+), voice note. Stored as sanitized HTML; render safely.
- **@mentions:** type @ → member picker; mentioned users get a notification (in Focus mode it goes to the bell only, no popup) and the message is highlighted for them; "Mentions" filter.
- **Schedule send:** dropdown on send button: Tomorrow 9:00 AM, Next Monday 9:00 AM, Custom date/time. "Scheduled" list per group to edit/cancel. Backend job sends at the time (APScheduler), as a normal message from the author.
- **Search:** global search across my groups (text, sender, date range) + search inside a group; click result → jump to that message.
- **Media, links & docs:** group info panel with tabs like WhatsApp: Media (image/video grid), Docs (files), Links (URLs auto-detected from messages, with preview title).
- **Pinned messages** per group.

### 10b Focus mode
- User toggles Focus: 30 min / 1 h / 2 h / until tomorrow 9 AM / custom. While on: no popups, sounds or badges bump live; notifications still save to the bell. Ends automatically. Others see a 🌙 on the avatar and "In focus until 3:30 PM" in chat/profile. Stored on user: focus_until.

### 10c Tasks: rich text + Activity panel
- Task description and comments use the same rich composer.
- **Changed later:** the task page now shows only **Comments** (a full-width section). Mid-way changes and the activity log are no longer on the task page or its badge; mid-way changes remain at subfolder level. The two points below describe the original panel.
- **Activity panel** on every task (right side, like ClickUp): 
  - **Mid-way changes** box: anyone with view access to the task can post a change request (rich text + files/URLs). Each shows author, time, reactions, replies, and a **Resolved** checkbox (assignee/head ticks it). Unresolved count shows as a badge on the task card.
  - **Comments** with @mentions, replies, reactions; a comment can be assigned to a person (shows "Assigned to X", Resolve).
  - **Auto activity log:** created, assigned, due date changed (from → to), progress changed, submitted, approved/changes requested, asset added.
- Same Mid-way changes box also at subfolder level (for changes not tied to one task).

### 10d Sidebar + create menu (ClickUp-style)
- Left sidebar tree: Home, My Day, Inbox (notifications), Chats, Calendar, Office board, then **Projects** → expandable project → subfolders. Collapse/expand remembered per user.
- "+" next to Projects (admin): new project. "⋯"/"+" on a project/subfolder opens a Create menu: Subfolder, Task, Checklist item, Deliverables, Requirement, Chat group (only options the user is allowed by permissions). Rename / delete / move via ⋯ (permissions apply).

### 10e Profile & settings menu (avatar menu)
- **Me:** My profile (name, photo, title, phone, bio), Change password, Notifications (per type on/off: tasks, reviews, chat, mentions, office board, bookings; sound on/off), Focus mode, Appearance (light/dark/system, compact/comfortable), Keyboard shortcuts, Help, Log out.
- **Admin only:** People (list + Invite), Companies, Workspace settings (company name, logo, working hours, holidays), Trash (restore deleted tasks/projects/subfolders/messages for 30 days, then purge), Export (CSV of tasks, status/attendance, deliverables), Security (active sessions, force logout).
- Everything deleted becomes soft-deleted (deleted_at, deleted_by) so Trash can restore it.

### 10f Extra ideas (optional, build only if chosen)
- **My Day:** one home screen per person: today's tasks + due soon, reviews waiting on me, unresolved mid-way changes on my tasks, mentions, my bookings, team status.
- **Message → task (CHOSEN — build in 10c):** ⋯ on any chat message → "Create task": opens the normal task form prefilled (title from first line, description = message text, message files as assets, project/subfolder from the group's linked subfolder if any). Task shows "Created from chat" link that jumps to the message; the message shows a small "Task created" chip linking to the task (live for everyone in the group). Assign rules still apply.
- **Workload view for heads:** each member's open tasks, due this week, status today; warn when assigning a task due on a day the person is on leave.
- **Ctrl+K command palette:** search and jump to any project, task, person, chat, or run actions.
- **Saved replies:** reusable message templates for common client updates.
- ~~Installable app (PWA) with push notifications on phones.~~ Tried and removed (see Phase 16).

## Phase 11b/11c — Google Drive, Docs, Sheets, Meet and booking invites
Extends the 11a Google connection (same OAuth app per company, same per-user connection).

- **One connection, one button.** Settings > Connected apps has a single **Connect to Google** that asks for every scope at once: `calendar.events`, `calendar.calendarlist.readonly` (Calendar, and Meet through its events), `drive.file` (files Task Manager creates) and `drive.readonly` (lets our own file browser list the person's Drive). One status (Connected / Needs reconnecting); there are no per-service buttons. Someone connected before Drive was added stays connected and sees one "Reconnect to Google once to turn on Drive, Docs & Sheets" prompt (`config.missing`); Drive actions answer `missing_scope` until then. Reconnecting keeps the same Google account (`login_hint`). If Google's screen is left partly unticked, Calendar still works and the app says what was not allowed (`result=partial`); with Calendar unticked the connection is refused (a working connection is never revoked by a failed attempt). A refresh that reports fewer scopes is remembered.
- **Drive-like file browser (ours, not Google's Picker).** `GET /integrations/google/drive/files?view=my|shared|recent|starred&parent=&q=&kind=any|document|spreadsheet&page_token=` lists the person's own Drive (read-only, 50 per page, folders first). The modal has a left nav (My Drive, Shared with me, Recent, Starred), search (debounced, looks through the whole view), grid/list toggle (remembered per browser), folder navigation with breadcrumbs, file-type icons and Google thumbnails, multi-select that survives navigation, and Load more. Opened from "Google Doc" or "Google Sheet" it lists only that type (plus folders so files can be found). Glass modal, theme tokens and the app's motion; no external script is loaded and no access token is sent to the browser.
- **One attach menu everywhere.** `AttachMenu` (src/features/google) is the only attach control: Upload from device, Google Drive, Google Doc, Google Sheet, Create new (New Google Doc / New Google Sheet). It is used by the task form assets, task page, chat composer, checklist items, mid-way changes, requirements and review submissions (all through `AssetPicker`), and the subfolder Google files card (Google items only). Clients get only the upload.
- **Attaching.** Only a link and facts are stored (name, Google mime type, kind, icon, modified time); the bytes stay in Drive. The browser sends just the file id: the server asks Google for the real name and address, so nothing can be forged. A Drive file is an ordinary `link` file with a `drive` block, so every screen that shows links already works; in chat it is sent as a file card (never as a photo). Docs, Sheets, Slides and other Drive files open in an inline preview dialog (Google's `/preview` embed, only for people Google lets in) with "Open in Google".
- **New Google Doc / Sheet.** In tasks, subfolders and every attach menu: creates an empty file in the person's own Drive (title optional) and links it. Files stay private to the creator until they share them in Google (the dialog says so).
- **Subfolders.** A "Google files" card on the subfolder overview. Members and admins add and remove, everyone who can open the subfolder sees the links; adding or removing notifies the subfolder's people. Removing only unlinks.
- **Meet.** Every booking gets a Google Meet: the first connected person's Google event is created with `conferenceData` (fixed request id, so a retry can't make a second Meet); everyone else's copy gets the same link as its location. If an account can't make Meet links the event is still written. The link is stored on the booking (`meet_url`) and shown as **Join Meet** to the host, the booker and admins; others see "Busy". **Start Meet** in the chat header makes an instant Meet (a one-hour event starting now on the sender's calendar, tagged so it is never pulled back in) and posts the link to the group. Team members only.
- **Booking from someone else's calendar.** Opening another person's calendar (or "Open calendar" from their profile, which lands on `#book` and scrolls straight to the free slots) shows a small, quiet **Scroll to book ↓** label at the bottom of the screen with a gently bouncing arrow (no bounce for reduced-motion users). It disappears as soon as the page is scrolled (any scrolling container), comes back on another person's calendar, is hidden when there is nothing to book (past day, on leave, no free time) and scrolls to the slots when clicked. Each free start time is a button ("Book 09:30"); a click opens the booking dialog with that day, time and length already filled in. The booking form is a normal dialog (it used to be a floating panel that could open off-screen).
- **Guests: two fields.** **Add members** is a searchable multi-select of the whole team. It loads from `GET /users/team`: every active admin and employee of every company (Piixel and Unwork), no paging or cut-off, never clients, never the caller, ordered by company then name (people without a company last, under "Other"). The list is grouped under company headers with counts (sticky while scrolling); each row shows avatar, name and job role (the profile job title, or the account role when there is none); chosen people become chips; search matches name or role. Only the host, who already has the booking, is left out of the list. **Invite by email** takes any address: type it and press Enter (or comma) to add it as a chip; the format is checked first (`name@company.com`), duplicates are refused, Backspace on an empty box removes the last chip, and Enter never submits the booking. Both lists become Google Calendar `attendees` of one event that also carries the Meet (`conferenceData`) and is created with `sendUpdates=all`, so Google emails every guest the invitation and it lands in their Google Calendar. The invitation comes from the event that owns the Meet (the host's, or the booker's when the host is not connected), so a guest is invited once; the host and booker are never added as guests, and a teammate picked and also typed by email is one guest. Cancelling a booking also uses `sendUpdates=all`. Rules: max 20 guests; addresses are validated and lower-cased; teammates must be active staff; clients can't add guests; saving with guests is refused with a message to connect Google if neither the host nor the booker has it connected. Teammate guests also get an in-app "Invited" notification. Guests are visible only to the people in the meeting and admins. (`GET /daily-status` rows also carry the person's `title`.)
- **Expired or revoked tokens.** Every Drive/Docs/Meet call refreshes the access token first and retries once if Google rejects it. A dead login marks the connection "needs reconnect" (Settings shows Reconnect, the person is told once) and the action answers 409 `{code: reconnect | not_connected | missing_scope, message, service}`; the UI shows a toast that opens Connected apps. A file Google won't show us says "pick it again".
- **Progress toast.** One shared component (`ProgressToastHost`, mounted once next to the other hosts; jobs are started with `runJob` in `services/jobs.ts`, state in `useJobsStore`): a glass card floating at the bottom right, one per job, stacked, with spring enter/exit animations (plain fades for reduced motion). Each card shows a title ("Uploading 3 files", "Assigning task"), "75% · 4 seconds left" (the estimate comes from the speed so far, excluding time spent paused; "Estimating time…" for the first second), and a thin progress bar along its bottom edge in the theme accent (`--tm-accent`; red on failure, green when done). Buttons: **Pause/Resume**, **Cancel**, **Expand/Collapse** (expanded shows every file with its own percent, Waiting, a tick or Failed) and a **⋮** menu (Retry, Cancel or Dismiss, Copy details). When a job finishes the card shows a tick and hides after 3 seconds. When it fails it shows the error and **Retry** (only unfinished files are tried again); the code that started the job keeps waiting, so the dialog or form that asked stays busy until the person retries (it then carries on as if nothing went wrong), dismisses (it receives the original error) or cancels (silently).
  - **Used for:** every file upload (`assetApi.upload`: attachments in tasks, chat, checklist, mid-way changes, requirements and submissions, voice notes, avatars, office photos, logos) uploaded one file at a time so each has real progress; adding files from Drive (progress by file; pauses between files); creating a Google Doc or Sheet; and creating a task, assigning a task (a task edit that changes the assignee) and submitting a task for review.
  - **Pause** on an upload stops the file in flight and starts it again from the beginning after Resume (a browser cannot freeze a request half-way). Single actions (assign, create, submit) have no pause, and show a moving bar with "Working…" instead of an invented percentage, because they have no real progress to report. Cancel on an action stops waiting for it; a request that already reached the server may still complete. If an upload is given up (cancelled or dismissed), the files already uploaded in that batch are removed again.
- **Restricted scope.** `drive.readonly` is a Google *restricted* scope. An **Internal** Workspace app can use it freely; an **External** app must pass Google's OAuth verification (and a security assessment) before more than 100 test users can use it, and refresh tokens of apps in *Testing* last 7 days. See backend/README.md.
- **Not done / by design.** Drive files are not shared automatically (sharing sends Google emails to people); creators share in Google. Clients have no Google connection, so they can't attach from Drive. The client meetings page has no list of bookings, and dashboard meeting rows don't show Join Meet yet (the calendar page does). Guests are not shown a busy/free check.

## Frame.io (client change requests from video review comments)
Connects a company's Frame.io (V4) account so a client's review comments land as a checklist of changes on the task that owns the video.

- **Connected apps shows two cards:** Google (one Connect button, scopes unchanged) and Frame.io. Connect / Reconnect / Disconnect are **admin-only** for Frame.io (employees and clients see no Frame.io card; the API answers 403). The card shows status (Connected / Needs reconnecting), the connected Frame.io account and the webhook state.
- **OAuth (Adobe IMS, V4).** Authorize `https://ims-na1.adobelogin.com/ims/authorize/v2`, token and refresh `https://ims-na1.adobelogin.com/ims/token/v3`; scopes `openid email profile offline_access additional_info.roles` (V4 has no Frame-specific scopes). API base `https://api.frame.io/v4`, header `Authorization: Bearer`. Credentials from `.env`: `FRAMEIO_CLIENT_ID`, `FRAMEIO_CLIENT_SECRET`, optional `FRAMEIO_REDIRECT_URI`; missing keys give "Frame.io not configured" (never an error). Tokens are Fernet-encrypted like Google's, stored **per company** (one connection per company, shared by its admins), refreshed automatically a few minutes before they expire and again once if the API answers 401; a dead refresh token marks the connection "needs reconnecting" and tells the admins once. The access token never reaches the browser.
- **Webhook created on connect.** After connecting we pick the Frame.io account (first one with an admin/owner role) and create a webhook in each of its workspaces for `comment.created`, `comment.updated`, `comment.deleted`, `comment.completed`, `comment.uncompleted`, pointing at `POST {PUBLIC_BASE_URL}/api/v1/integrations/frameio/webhook` (the API is mounted under `/api/v1`). The signing secret is returned once, so it is stored encrypted. Needs a public HTTPS `PUBLIC_BASE_URL`; without one the card says so and the rest still works. Disconnecting deletes the webhooks.
- **Receiving.** Verify `X-Frameio-Signature` (`v0=` + HMAC-SHA256 of `v0:{X-Frameio-Request-Timestamp}:{raw body}`, constant-time compare, timestamp within 5 minutes), answer `200` at once and do the work in a background task. Frame.io's payload has only ids (`type`, `resource.id`, `account.id`, `workspace.id`, `user.id`), so the comment is fetched from the API. Duplicates are dropped by an event key (`type` + resource id + the comment's `updated_at`/`completed_at`) kept in a TTL collection (`frameio_events`), so Frame.io's retries and double deliveries do nothing twice. Unknown connection or bad signature: 401 / ignored, no detail leaked.
- **Task link.** A task has an optional `frameio` block `{file_id, account_id, name, view_url, project_id}`. In the task form and the task page, **Link Frame.io video** takes a pasted URL (file id read from `/view/<file id>`) or **Pick file** (browse workspace > project > folders > files through `GET /integrations/frameio/browse`). The server asks Frame.io for the real name and address, so nothing is forged. Whoever can edit the task can link and unlink. Several tasks may link the same file; a comment goes to each.
- **Client change items.** On `comment.created` where the author's email is **not** a company address (not a user of ours and not on a company domain), a top-level comment becomes a `ClientChange` on the linked task: text, author name and email, the Frame.io comment id, timecode `hh:mm:ss` (the API's `timestamp_as_timecode` is used, frames dropped; when only a frame number comes back it is divided by 24 fps, because V4 exposes no frame rate), a deep link to that moment (`view_url?t=<seconds>`), done flag. A reply from the same kind of author is stored on its parent item as a threaded reply; replies by team members are shown as replies but never create items. Comments by company members are ignored.
- **Checklist on the task.** Task page: a "Client changes" section (count "3 of 5 done"), each row a checkbox, timecode chip (opens the moment in Frame.io), author, text and threaded replies. Task cards show a small "n open client changes" badge. Ticking in Task Manager is local only (it does not complete the comment in Frame.io). Items are removed with the task (trash flow).
- **Sync.** `comment.completed` / `comment.uncompleted` tick and untick the item; `comment.updated` refreshes text and timecode; `comment.deleted` removes the item (or the reply). Events for comments we never stored are ignored.
- **Notifications.** A new item notifies the task's assignee and the subfolder's head(s) (never the connector's own actor; de-duplicated): "Client Name requested a change at 01:23 on Video.mp4: <text>" (type `client_change`, link `<role base>/tasks/<id>?change=<item id>`). Opening it opens the task, scrolls to the item and highlights it. Completed / uncompleted do not notify. The notification shows the moment as `mm:ss` under an hour (`1:02:03` after). The head can open the task page even if they are not on it (a task with a linked video counts the subfolder's heads as people on it). Uses the existing `notify()` (bell, live socket, push) and respects people's notification preferences.
- **Rules kept.** UI uses shared components and `--tm-*` tokens; link / unlink / connect / disconnect use `useConfirm()` and a success toast; no existing feature is removed. Backend tests (separate test DB, Frame.io HTTP mocked with respx): signature, dedupe, comment lifecycle, notification recipients, admin-only connect, token refresh.
- **Not done / by design.** No writing back to Frame.io (no replies or completion from Task Manager). Frame rate is assumed 24 when Frame.io gives only a frame number. `?t=` on the deep link is not documented by Frame.io; if it is ignored the link still opens the right file.

## Phase 12 — Visual polish (look only, no behaviour removed)

All of it is shared components in the current theme colours (`--tm-*`), so admin, employee and client get the same thing. Every animation honours `prefers-reduced-motion`.

- **Hold to Delete** (`components/ui/HoldToDelete.tsx`, used by `ConfirmDialog`, so it applies everywhere something is deleted). The delete confirm shows Cancel and a pill with a trash icon and "Hold to Delete". Holding it (mouse, touch, or Enter / Space) for about 1.2 s sweeps a soft red fill left to right; letting go early slides the fill back and nothing happens. When the fill completes the pill shakes once, then the delete runs (through the same `useConfirm` action, success toast and notifications as before). A confirm counts as a delete when it is `danger` and its label or title says delete / remove ("Hold to Delete task", "Hold to Remove"); other dangerous confirms (sign out, request changes, cancel booking…) keep the plain red button. Reduced motion: no shake, the fill snaps back.
- **Deliverables as a zigzag timeline** (subfolder, `ZigzagTimeline` + `DeliverableCard`). Each type's items are small numbered cards (01, 02…) with a coloured pin on top (grey before work starts, theme colour while in progress, green when done), alternating left and right and joined by dashed curved connectors. A card shows the title, a one-line description (the type and the stage it is in; deliverables have no free-text description), who changed it last, the stage ticks with a progress bar, the stage picker, "Show stages" and, for heads, the delete bin. Cards fade and float in as they scroll into view, lift slightly on hover, and a finished card glows in the theme accent. On phones it is a single column with straight dashed connectors. The client's read-only deliverables view is unchanged.
- **Focus mode toggle** (top bar, `FocusMenu` + `FocusToggle`). The moon button is now a dark pill switch: switched on, the knob slides across, the moon glows, tiny stars twinkle, a soft light beam spreads down from the switch, and the rest of the page dims and blurs slightly (the existing Focus veil gets a 1.5 px blur; the top bar stays above it so the switch keeps glowing). Switching off runs it all in reverse. Clicking still opens the same panel (pick how long, or End focus), because Focus mode has a duration.
- **Download button** (`components/ui/DownloadButton.tsx`; `AssetDownloadButton` for uploaded files). A rounded-square button with a download icon. On click it morphs into a round progress ring that fills with the real download progress (a spinning ring when the server does not send the size), then into a filled check circle, and returns to the download icon after 2 seconds. On failure it shows a red "!" (and the usual error toast); clicking again retries. Used for every uploaded file or asset download: task assets, requirement attachments, review submissions, activity files, chat files and the admin CSV exports. Links and Google Drive files still open in a tab.

## Phase 13 — Send animation, booking confirmation, floating scrollbar (look only)

Shared components in the current theme colours, the same for admin, employee and client. All of it honours `prefers-reduced-motion`.

- **Send button** (`components/ui/SendButton.tsx`, used by `ConfirmDialog` when a confirm has `send: true`). On click the plane icon flies off along a curved dashed trail, the button morphs into a pill with a check circle and "Sent!", and goes back to normal after 1.5 s. On failure it shakes and reads "Failed · Retry" (a click retries). The confirm dialog stays open about 1.2 s on "Sent!" before it closes. Used for: task submit, approval requests, booking save, client meeting booking and chat invite links. Deliverables have no submit action (their stage is changed with a picker), so nothing was changed there.
- **Chat send** (`SendFlight`, in the composer): a small plane leaves the send button in about 300 ms while the message bubble slides in (the existing `tm-msg-in`). It never delays sending.
- **Booking confirmed popup** (`BookingConfirmedModal`, Calendar). After a booking is saved: a confetti burst, a ticket-style card that flips in (date in large type, time, length, guest avatars, the Meet link with a copy button), a check that draws itself, and the buttons Open in Google Calendar (your calendar on that day), Join Meet and Done. It closes with a scale-out.
- **Floating scrollbar: removed.** The custom pill on the right (up-arrow, thumb, clock) is gone from the page and from dialogs; the browser's normal scrollbar is back everywhere. The Folders panel on the left still hides its own scrollbar (`scrollbar-none`, it still scrolls), and the left rail is unchanged.

## Phase 14 — Deliverable dropdowns and editable stages

- **Each type is a dropdown too.** In a subfolder's Deliverables, every type section (Creatives, Reels...) starts collapsed and shows only its header: the type name, "1 done / 4 remaining", "1 of 5 done", a small progress bar and a chevron. **Add more** and **Remove type** stay in the header (heads and admins). Opening it slides out that type's items (Creatives 1, Creatives 2...) exactly as before. Several types can be open at once; reduced motion opens and closes instantly (`TypeSection` in `DeliverablesTab.tsx`).
- **Each deliverable is its own dropdown.** The Deliverables section in a subfolder is always visible (there is no dropdown around it). Every deliverable card (Creatives 1, Reels 2…) starts collapsed and shows the coloured pin, its number (01, 02…), its name, its current stage, a small progress bar and a chevron. Clicking it opens it smoothly to the stage ticks, a line saying where it is and who changed it last, the stage picker, "Show stages" (the labelled stepper) and, for heads and admins, **Edit stages** and delete. Several can be open at once. Reduced motion: they open and close instantly. Deliverables have no attachments yet, so there is nothing to attach in the opened card.
- **Edit stages** (button inside an opened deliverable; admins and the heads of that subfolder only; members, clients and other subfolders cannot). It edits the stages of the whole subfolder, not just that deliverable. A dialog lists the stages in order: rename by typing, **Add stage**, drag the grip to reorder, and delete with **Hold to Delete** (the shared pill). Between 2 and 12 stages, names 1-30 characters and unique; the last stage is the finish line. Changes are saved together (after the usual confirm) and apply to every deliverable of the subfolder in all months; the team is notified.
  - Stages are stored on the subfolder as `{key, label}`; items point at the stable `key`, so renaming and reordering never move an item and its ticks stay on stages that still exist.
  - A stage with deliverables on it shows a warning before you delete it ("2 deliverables are on this stage…"), counted over all months (`GET /subfolders/{id}/deliverables/stages/usage`). Deleted stages are listed as "Will be deleted when you save" with Undo. On save, items on a deleted stage move to the nearest stage before it that still exists (or the first); the server refuses with 409 `stage_in_use` unless the request confirms with `move_items`.
  - `PUT /subfolders/{id}/deliverables/stages` takes `{stages: [{key?, label}], move_items}` (a `key` keeps a stage, none adds one, stages left out are deleted) and answers with the tracker. `GET .../deliverables` now also returns `stage_labels` (key to name); `stages` stays the ordered list of keys.
- **Defaults.** New subfolders start with Shooted → Editing → Reel → Posted. Subfolders created before this keep their seven original stages until someone edits them, so nothing already tracked changes. The client portal, CSV export (stage names, not keys) and the portal summary (counts by stage name) follow each subfolder's own stages.

## Phase 15 — Task timer (play / pause on every task card)

One timer per person, started from any task card. It builds on the per-task timer that already existed (Phase 4): the same sessions, the same totals, the same rules about who may run it.

- **Entries.** The `time_entries` of this phase are the existing `time_logs` collection, not a second one: one document per session with `user_id`, `task_id`, `subfolder_id` (new; empty on older sessions), `started_at`, `ended_at` (empty while running) and `seconds`. `running` is kept as the flag the database index uses.
- **One running entry per person, enforced by the database** (unique partial index on `user_id` where `running`), not just by the app. Starting closes the person's running entry and opens the new one in one call; if two starts arrive at the same moment (two tabs, a double click) the loser's insert is refused, it closes the winner's session and tries once more, so exactly one entry is ever running.
- **Time comes from the server.** Start and end are stamped with the server clock and seconds are worked out from the saved timestamps; the browser sends no times. The browser only ticks the clock between answers, starting from the server's totals.
- **API** (`/timer`; start, pause, resume and current are always about the signed-in person):
  - `POST /timer/start {task_id}`: only the assignee of an open task (same rule as before: 403 otherwise, 409 for a submitted or approved task). Closes the running entry, if any, and opens a new one. Playing the task that is already running changes nothing. The answer names the task it closed (`stopped_task`).
  - `POST /timer/pause`: closes the running entry (409 if none).
  - `POST /timer/resume`: opens a new entry on the task paused last, if it is still open and theirs (409 otherwise).
  - `GET /timer/current`: `{server_now, state: running | paused | idle, task{id, title, subfolder_id, progress, total_seconds}, started_at, stopped_task}`.
  - The per-task `POST /tasks/{id}/timer/start|stop` stay and use the same code. A person's timer is not shared with anyone, so these calls send no notifications.
- **Play / pause on task cards.** One shared control (`TaskTimerButton`, `features/tasks/components/TaskTimer.tsx`), a round button, charcoal with a play glyph, green with a pause glyph and a soft pulse while running. It shows only on tasks you can work on (you are the assignee and the task is open) and is used by: the Tasks page list rows and its detail panel (My tasks, All tasks, Pending review), the subfolder Tasks tab rows and the overview card, the dashboard "My tasks" rows, and the task page. Clicking it never opens the card. The calendar and the other boards show no task cards today, so there is nothing to add there; a new task card must use this component.
- **Switching.** Play on another task pauses the current one and starts this one, with a small toast "Paused X, started Y" (or "Started Y", "Paused X", "Resumed X"). All cards follow the server's answer at once (`useTimerStore`); lists fetch again after every change, and when the tab regains focus (a timer changed in another tab or on another device).
- **Running card.** The running task's card gets a green edge (row) or border and soft ring (subfolder card) and a live time chip with a pulsing dot, counting from the server's total. Theme tokens only (`--tm-success`, `--tm-ink`, `--tm-card`), so it follows every theme and dark mode; the pulse is off under reduced motion.
- **Left rail timer** (`RailTimer`, bottom of the rail, every role except clients). Idle: a small play icon (a lavender filled one when a timer is paused and can be resumed). Running: a ring that fills with the task's progress, a clock glyph and a pulsing green dot. Hovering shows a tooltip with the task name and its live time (`MM:SS`, `H:MM:SS` from one hour). Clicking opens a small glass panel: the current task, the live time, a progress bar, **Pause** / **Resume** and **Open task**. The rail reserves its height when it works out what fits, so nothing is cut off.
- **Browser tab title.** While the timer runs the tab reads `▶ 42:18 · Task name` (the task's total time, ticking every second from the server's number); when it stops or is paused the normal title comes back (`useTimerTitle`, mounted once in `AppShell`).
- **In sync everywhere.** Every change (play, pause, switch, a task submitted or reassigned while running) is pushed by the server over the websocket chat uses: a `timer` message with the person's full state to all of their tabs and devices, so every card, the rail and the tab title agree at once; the app asks again when the socket reconnects and when the tab regains focus. Lists on the open page fetch again when the timer moved. Signing in as someone else clears the previous person's timer.
- **Working now (subfolders only).** `GET /timer/working/{subfolder_id}` lists who has a timer running on a task of the subfolder (`{task_id, started_at, user}`); allowed for anyone who can open the subfolder (`subfolder.view`: admins and the staff of its project), 403 for everyone else, clients included. Changes arrive as `presence` messages (`{subfolder_id, task_id, running, started_at, user}`) sent to exactly those people. On the subfolder's Tasks tab and overview card each task shows avatars with a pulsing green dot for the people working on it; the Heads and Members cards mark who is working in this subfolder right now ("Working now" and a dot). Nothing of this shows outside subfolders, and the task list pages keep showing only your own running state.
- **Not done / by design.** Other people's tasks show their running state and live time but have no button: only the assignee can run a timer.

## Phase 16 — Installable app (PWA): removed

The app is **not** installable any more. It was built (manifest with shortcuts, a minimal service worker, a Settings > Install app page, a dot on the app icon while a timer ran) and then taken out completely: no `manifest.json`, no service worker, no icons for it, no install page or menu item, no badge code and no `/shortcut/*` routes. There was never a PWA plugin in the Vite config.

- **Cleanup for people who installed it.** On every start (`main.tsx` calls `removeLegacyServiceWorkers`, `utils/removeServiceWorkers.ts`) the app unregisters every service worker of the site, deletes any cache one made and clears the icon badge. It never throws, and does nothing where there is nothing to remove. An installed copy keeps its window until the person uninstalls it from the browser (chrome://apps, or the app's menu > Uninstall); it then just opens the website. Keep this call for a few releases; once nobody can still have the old worker it can go.
- **What stays.** The timer, the left rail timer, the browser tab title and "working now" in subfolders (Phase 15) are unchanged. The browser-tab icon is still the new lavender check (`public/favicon.svg`); the page colour `theme-color` is back to `#F6F5F9`.

## Phase 17 — Desktop helper: removed

A desktop helper (Tauri app with a floating timer button and tray icon) was built and then taken out completely. Nothing of it is left in the repository.

- **Gone:** the `/desktop` app, its GitHub Actions release workflow (`.github/`), Settings > Desktop app (`DesktopAppSection`, its menu item and its tests).
- **Gone from the backend:** the long-lived helper sign-in (`client` / `device_name` on `POST /auth/login`, `DESKTOP_REFRESH_DAYS`, the `cl` claim on refresh tokens, `client` / `device_name` on sessions and in Settings > Security), the Tauri CORS origins (`DESKTOP_ORIGINS`) and `GET /tasks/recent`. Sign-ins are all web sign-ins again: refresh tokens last `REFRESH_TOKEN_DAYS` (7).
- **What stays (Phase 15):** the `/timer` endpoints, play / pause buttons on task cards, the left rail timer, the browser tab title, "working now" in subfolders and the `timer` websocket message. They belong to the web app.
- **Old data:** sessions saved while the helper existed may still carry `client` / `device_name` fields in the database; they are ignored.

## Phase 18 — Monthly Report (rail item "Monthly Report", admin and employee panels)

One report per employee per month: attendance, tasks, time and changes. Read-only everywhere; the only action is **Download PDF**.

- **Who sees what** (`can(user, "report.view", target_id)`): an employee sees only their own reports; an admin sees every employee's; heads and clients see none (403, and there is no menu item or route for clients). Reports exist for users with the role `employee`.
- **API** (`/reports`): `GET /reports/monthly?month=YYYY-MM&company_id=&q=` (admin: one row per employee for the list), `GET /reports/monthly/all.zip?month=&company_id=&q=` (admin: the listed employees' PDFs in a ZIP), `GET /reports/monthly/{user_id}?month=` (the report as JSON) and `GET /reports/monthly/{user_id}/pdf?month=`. A future month is 422. Nothing can be created, edited or deleted through the API.
- **Current month = live.** Built from the live data on every request and marked `in_progress`. The page refreshes it every 30 s while visible, on window focus, and when a timer, daily-status or notification event arrives over the websocket.
- **Past months = frozen.** A finished month is built once, saved in `monthly_reports` (`user_id`, `month`, `data`, `finalized_at`; unique on user + month) and from then on returned unchanged, whatever happens to tasks or attendance afterwards. A scheduler job on the 1st at 00:30 freezes the month that just ended for every employee who existed by its end. If the server was down, the first request for that month makes the snapshot instead, once.
- **Content, page 1 (summary):** name, company, role, month; attendance counts (Present / WFH / Leave / Half day) and average login time; tasks assigned, completed, early, on time, late and pending; total time tracked and average per working day; total changes requested; the top 3 tasks by time spent.
- **Content, page 2+ (details):** an attendance table (date, status, login time) and one row per task: name, description cut to about 80 characters, project / subfolder, start, due and completed dates, result (Early / On time / Late +X days / Pending), time spent, changes (count and the last resolved date) and the files and links from the task's submissions (count; links are clickable, uploaded files are only named because they cannot be opened without signing in; no previews).
- **How the numbers are worked out** (no new status or task logic; all from existing data):
  - **Login time** = when the day's status was first set (`daily_status.first_set_at`, new; older records fall back to `set_at`, the latest change), shown in the office timezone. Average login = the mean of those times.
  - **Which tasks:** assigned to the person and either due in the month, or completed in the month, or (with no due date) created in the month. A task still open when its due month is over stays in that month's report as Pending and is not repeated in later months.
  - **Completed** = approved; its completed date is the date of its latest approving review. **Early** = completed before the due date, **On time** = on the due date (or no due date), **Late +X days** = after it, **Pending** = not approved.
  - **Time** = the person's timer sessions that started in the month (a running one counts up to now); a session counts on the day it started. **Average per working day** = total / days with status Present, WFH or Half day (days with time logged if no status was set). Time per task is the same month-only sum.
  - **Changes requested** = Mid-way change requests (Activity panel) on the report's tasks; the row shows the count and the latest resolved date. Reviews sent back for changes are not counted here.
- **PDF** is made on the backend (`reportlab`, portrait A4, lavender headers and charcoal text like the app, repeating table headers). Built-in fonts only: characters outside Western Latin print as `?`. Filename `Monthly-Report-<Name>-<YYYY-MM>.pdf`.
- **Employee view** (`/app/reports`): month picker (arrows, "This month", a month field; no future months), the report preview and Download PDF.
- **Admin view** (`/admin/reports`): month picker; one row per employee with company, Present / WFH / Leave / Half day, on-time % (early or on time, of completed tasks), hours tracked, **View** (opens that report on the same page, `?user=`) and **PDF**; filters for company and name; **Download all (ZIP)** follows the same filters.
- **Look (seventh redesign: two charts only):** a top bar (month picker, In progress / Final chip, Download PDF) and a light-card grid (12 columns from 1100px, 2 below, 1 on mobile). Admins get a header card first (avatar, name, role, company, month, working days; chips for overdue tasks, average delay of late tasks, changes requested, leave dates). Row 1: **Attendance** (status chips and the tinted calendar; no other chart) and the **Login** log, a plain table with one row per day (`Mon 2 Nov`, status dot and word Present / WFH / Half / Leave, login time, a dash on leave days; the usual login on the right; scrolls after 10 rows). Row 2: **Time tracked** (the total, one bar chart of hours per day with the busiest day highlighted, and every task with its time and a thin share bar; click a task to open it). Row 3: the task table (Task + project, Start, Due, Completed, Status pill, Time, Changes and Files as count chips that expand; sorted Overdue, Late, Pending, then done). There are no KPI cards, login chart, project donut or task-status donut any more. Status words: **Early by Xd**, **On time**, **Late by Xd** (done after the due date), **Overdue Xd** (not done, due date passed; counted in `tasks.overdue`, not in Pending), **Pending**. The report carries `time_by_day` and `time_by_project` (older frozen snapshots do not; the chart then says no time was tracked). The PDF (landscape A4) follows the same order: header and summary chips, Attendance and Login side by side, Time tracked (matplotlib bar chart in `app/services/report_charts.py`, then the task times), then the task table, which continues onto more pages when long.
- **Which tasks (changed):** a task the person tracked time on this month is listed even if it was not assigned to them or not due/finished in the month, so Time spent and the task list always match. **Working days** = the month's days up to today minus the weekly offs and holidays that apply to the person's company (`attendance.scheduled_days`, `off_dates`).
- **Not done / by design:** reports for admins or clients; a "changes requested" count for sent-back reviews; a PDF font for non-Latin names; links to uploaded files; emailing the reports.

## Phase 19 — System notifications (browser Notifications API)

New notifications also appear as a Windows / macOS system notification while the app is open in a browser but not in front of the person.

- **Enable:** Settings > Notifications > Alerts has an **Enable Notifications** button (the browser asks only after that click, never on page load) with this browser's state (Allowed / Blocked / Not enabled) and, once allowed, **Send a test**. The saved "Desktop popups" switch is per account; the browser permission is per browser, so a second device must press Enable once.
- **When one is shown:** the person has Desktop popups on, the browser allowed it, and they are not looking at the app: the tab is hidden or minimised, or the browser window is behind another app. While they look at the app the in-app toast is shown as before and no system notification is made.
- **What triggers it:** every live notification the server pushes (task assigned, due tomorrow / today, overdue, reminders, task updates, reviews, mentions, bookings...) and chat messages, after the server's own filters: the per-kind switches (`notif_prefs`), Focus mode and muted chats / subfolders. Nothing was added to the backend or to the in-app bell, toasts or sounds.
- **Click:** brings the browser forward and opens the notification's link (the task page for task notifications).
- **No duplicates:** the notification id is the OS tag, a repeat of the same id is ignored in the same tab, and when several tabs are open the first one to claim the id (`localStorage`, one minute) shows it.
- **Web Push (app closed): built.** A notifications-only service worker, `public/sw.js` (no manifest, no install button, no caching), shows the push and opens or focuses the app on the notification's page when clicked. The app registers it and subscribes after login (`features/notifications/webPush.ts`, `POST /push/subscribe`), and saves the subscription again if the browser replaced it (on focus every 10 minutes, and when the worker reports `pushsubscriptionchange`). `notify()` pushes the same events as the in-app notifications, with the system sound, to every subscribed browser; the worker stays quiet when the app is visible and focused. Needs `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` on the backend (`python -m scripts.generate_vapid`). `removeLegacyServiceWorkers` removes every OTHER worker and keeps `/sw.js`. Settings > Notifications shows the permission status with "Turn on notifications" and "Send test notification" (`POST /push/test`).
- **Realtime connection.** The websocket reconnects with backoff after a drop, keeps retrying while the server is unreachable (Render waking up) without signing the person out, replaces a silent connection, reconnects at once when the network returns or the tab is shown again, and reloads the bell afterwards.

## Phase 20 — Subfolder visibility (backend only, no UI yet)

Every subfolder has a `visibility`: **private** (the default), **view_only** or **open**. It decides who beyond the subfolder's own members and heads can see it.

- **private:** only its members, the heads of that subfolder and admins can see it. Nobody else gets any of its data: not the subfolder, its tasks, checklist, deliverables, mid-way changes, working-now list or files, and its name is left out of project pages, the sidebar tree, requirement tags and chat groups.
- **view_only:** every team member (admin or employee) of one of the project's companies can also see and read it, but cannot add or edit tasks, add checklist items, move deliverables, post comments or mid-way changes, or link a chat group to it.
- **open:** the same people can see it and work in it like a member (employees still assign tasks only to themselves; editing a task still needs being its creator or a head; only heads and admins manage members, stages and visibility).
- **Who can change it:** `PATCH /subfolders/{id}/visibility` with `{"visibility": "private" | "view_only" | "open"}`: admins and the heads of that subfolder only (403 for everyone else, 422 for any other value). It answers with the subfolder (`visibility`, `can_set_visibility`, `can_work`) and notifies its members.
- **Where it is enforced:** one rule in `core/permissions.py` (`sees`, `works_in`, the `subfolder.view`, `task.view`, `checklist.*`, `deliverable.*`, `activity.post` and `chat.link` actions) and one list filter in `services/projects.py` (`visible_filter`, `visible_subfolders`, `project_ids_for_staff`). Lists are filtered, never just flagged: `GET /projects` and `GET /projects/{id}` (only visible subfolders, and `subfolder_count` counts only those), `GET /sidebar/tree`, `GET /tasks` (the subfolders you can open, plus tasks assigned to you), requirement tags and the requirement subfolder filter, chat groups (a subfolder you cannot open is not named) and the live "working now" presence. Hidden items answer 403 on direct access.
- **Stays as it was:** a task assigned to you stays visible to you even if you are no longer in a private subfolder; chat groups remain visible to their own members; clients keep their access through the project (portal, deliverables, requirements, their invited chat groups), because visibility is about the team; admin-only exports, trash and dashboards are unchanged.
- **UI:** the subfolder's **Edit subfolder** dialog has a **Visibility** selector (three radio cards, each with a one-line explanation) for admins and the heads of that subfolder only; it saves with the rest after the usual confirm. A small icon marks every subfolder in the sidebar tree, the project's folder cards and the subfolder page (lock = private, eye = view only, globe = open; the tooltip says what it means). Where someone can read a subfolder but not work in it, a "View only" badge shows next to its name and on its folder card, the subfolder page says so, and the composers for comments and mid-way changes are hidden (the API sends `can_post`, and each subfolder carries `can_work` and `can_set_visibility`). Task and chat-group pickers list only subfolders you can work in, so view-only ones are not offered. Private subfolders you are not in are never listed anywhere (sidebar, project page, task lists, requirement tags, chat groups, timer presence); the command palette and calendars do not list subfolders.
- **Storage:** `subfolders.visibility` and `subfolders.company_ids` (a copy of the project's companies, kept in step when the project's companies change, so permission checks need no extra lookup). On every start, subfolders without a `visibility` become `private` and every subfolder gets its project's companies (`core/db.py` `migrate_subfolders`, safe to repeat). A shared subfolder is visible only to people whose company is one of the project's companies; people without a company never see someone else's shared subfolder.

## Emails (Gmail API, no SMTP)

Render's free tier blocks SMTP, so email goes out over HTTPS through the Gmail API. This replaces the old "Google Workspace SMTP" line.

- **Sender mailbox (workspace-wide, one):** Settings > Email (admin only). "Connect sender mailbox" runs Google OAuth with the Piixel OAuth app (`GOOGLE_PIIXEL_CLIENT_ID/_SECRET`, company set by `EMAIL_OAUTH_COMPANY`) and the scopes `gmail.send`, `openid`, `email` (the last two only to learn the address). The refresh token is Fernet-encrypted (`INTEGRATIONS_FERNET_KEY`) and never returned by the API. The page shows the connected address and status (Connected / Needs reconnecting), **Reconnect**, **Disconnect** (revokes the token) and **Send test email** (to the signed-in admin).
- **Shared service** (`backend/app/services/email.py`): `send_email(to, type, subject, heading=, text=, button_label=, path=)` returns at once and sends in the background. Up to 3 retries after the first try (5 s, 30 s, 2 min). A revoked token is not retried: the mailbox becomes "Needs reconnecting". The display name is always "Task Manager". Nothing connected is logged as a failure, never raised to the caller.
- **Email log (admin only):** every email gets a row (`email_log`): to, type, subject, status (queued / sent / failed), error, attempts, created/sent time. Shown under Settings > Email (last 50); `GET /email/log`.
- **Template** (`email_template.py`): one mobile-friendly HTML layout (max 600 px, inline styles) in the lavender theme (#26252C, #CDBDEB, #F4F2F8, #FFFFFF): heading, short text, one button, small footer, plus a plain-text part. The button link is always `FRONTEND_URL` + the exact page path; links are never hard-coded.
- **API (all admin-only except the callback):** `GET /email`, `POST /email/connect`, `GET /email/callback` (signed state), `DELETE /email`, `POST /email/test`, `GET /email/log`.
- **Collections:** `email_sender` (one row: address, encrypted refresh token, status), `email_log`.
- **Env:** `EMAIL_REDIRECT_URI` (must equal an Authorized redirect URI of the Piixel OAuth client), `EMAIL_OAUTH_COMPANY` (default Piixel), `FRONTEND_URL`, `INTEGRATIONS_FERNET_KEY`, `GOOGLE_PIIXEL_CLIENT_ID`, `GOOGLE_PIIXEL_CLIENT_SECRET`.
- **Not wired yet:** the service exists and is tested; sending task assigned / approval waiting / changes requested / client tagged / client approval pending emails is the next step (call `send_email` next to the matching `notify()`).

## Collections
| Collection | Key fields |
|---|---|
| companies | name |
| users | name, email, password_hash, role, company_id, avatar_url, is_active, created_at |
| files | owner_id, name, mime, size, kind (upload/link), storage_key, url, drive{file_id, mime, kind, icon_url, modified_at} (Drive files: kind link + drive), created_at |
| notifications | user_id, type, title, body, link, actor_id, read, created_at |
| daily_status | user_id, date (YYYY-MM-DD), status, set_at (latest change), first_set_at (first set that day = login time) — unique (user_id, date) |
| bookings | host_user_id, booked_by, start, end, title, note, attendees[{email, name, user_id}], meet_url, meet_owner_id, created_at |
| projects | name, company_id, client_ids, created_by |
| subfolders | project_id, name, head_ids, member_ids, visibility (private / view_only / open), company_ids (the project's companies), file_ids (linked Google files), deliverable_stages[{key, label}] (null = the legacy seven), created_by |
| tasks | subfolder_id, project_id, title, description, assignee_id, created_by, due_date, priority, status (todo/in_progress/submitted/changes_requested/approved), progress, asset_ids, total_seconds |
| time_logs (the timer's time entries) | task_id, user_id, subfolder_id, started_at, ended_at (empty while running), seconds, running — one running entry per user (unique partial index) |
| task_reviews | task_id, round, submitted_by, approver_id, note, file_ids, decision (pending/approved/changes_requested), comments, decided_at |
| checklist_items | subfolder_id, text, done, done_by, done_at, attachments, created_by |
| deliverable_plans | subfolder_id, month, items[{type, number, title, stage (a stage key of the subfolder), updated_by, updated_at}] |
| office_posts | author_id, text, category, emoji, reactions, seen_by, resolved, created_at |
| chat_groups | name, member_ids, client_ids, subfolder_id, created_by |
| messages | group_id, sender_id, type, body, file_id, reply_to, forwarded_from, reactions, delivered_to, seen_by, deleted_for, deleted_for_all |
| client_approvals | message_id, group_id, question, approve_label, reject_label, status, reason, answered_by, next_reminder_at |
| invites | group_id, token, created_by, expires_at, used_by |
| scheduled_messages | group_id, author_id, body_html, file_ids, send_at, status (scheduled/sent/cancelled) |
| task_activity | task_id or subfolder_id, kind (change_request/comment/log), body_html, file_ids, author_id, assigned_to, resolved, resolved_by, reactions, parent_id, created_at |
| monthly_reports | user_id, month (YYYY-MM), data (the finished report as the API returns it), finalized_at; unique on user + month |
| sessions | user_id, user_agent, ip, revoked, created_at, last_seen_at |
| (users extra fields) | title, phone, bio, focus_until, settings{theme, density, notif_prefs, sound}, sidebar_state |
| requirements | project_id, subfolder_id (optional), title, details, attachment_ids, created_by, history[{details, attachment_ids, edited_by, edited_at}], created_at |

## Phases
1. DONE — setup, auth, users, files, notifications, bell/toasts/confirm.
2. Daily status + login popup + Today overview + calendars + bookings; remove punch/break.
3. Projects, subfolders, heads, members, permissions helper; project → subfolder UI, head badges.
4. Tasks: create form, assets, progress bars, timers, due-date reminders (APScheduler).
5. Submission + head review rounds; approver dropdown, review inbox, Changes requested section.
6. Checklist + deliverables tabs in subfolder.
7. Office board page + dashboard card.
8. Chat, invites, client approvals + 24h reminders, client portal.
10. Upgrades (see Phase 10 section), built as 10a–10f.
11a. DONE — Google Calendar (Piixel) via reusable integrations module; same settings for all roles.
11b. DONE — Google Drive, Docs/Sheets creation + inline preview, Meet links on bookings and Start Meet in chat, graceful revoked/expired tokens.
11c. DONE — one Connect to Google (all scopes at once), one shared attach menu, our own Drive-like file browser (drive.readonly), booking form fix + guests (members and email) invited through Google Calendar with Meet and sendUpdates=all, Scroll to book cue and clickable free slots (see Phase 11b/11c).
11d. DONE — Add members lists the whole team of both companies grouped by company (`GET /users/team`), a quiet Scroll to book cue, and a shared progress toast for uploads, Drive attaches and task create/assign/submit (see Phase 11b/11c).
12. DONE — visual polish: Hold to Delete, zigzag deliverables timeline, Focus mode pill toggle, morphing Download button (see Phase 12).
13. DONE — Send animation (+ chat mini plane), booking confirmed popup, floating scrollbar with back-to-top and clock (see Phase 13).
14. DONE — each deliverable is its own dropdown (collapsed by default, several can be open), and per-subfolder editable stages (rename, add, hold-to-delete, drag to reorder) from an opened deliverable (see Phase 14).
15. DONE — task timer: play / pause on every task card, rail timer, tab title, "working now" in subfolders (live), one running timer per person, "Paused X, started Y" toast, live time on the running card (see Phase 15).
16. REMOVED — installable app (PWA): built, then taken out completely; old caching service workers are unregistered on start, only the notifications worker `/sw.js` stays (see Phase 16).
17. REMOVED — desktop helper: built, then taken out completely, with its backend parts (see Phase 17). The timer stays in the web app (Phase 15).
18. DONE — Monthly Report: live current month, frozen past months, PDF and ZIP downloads, admin list and employee view (see Phase 18).
20. DONE (backend) — subfolder visibility: private / view only / open, who can change it, enforced on every subfolder, task, checklist, deliverable, chat and requirement response (see Phase 20). No UI yet.

## Leave / work-from-home requests (backend)

An employee asks for **leave** or to **work from home** and sends it to one admin of their own company; that admin approves or rejects it. Backend only for now (`routers/leave_requests.py`, `services/leave_requests.py`, `models/leave_request.py`, collection `leave_requests`).

- **Fields.** Employee, company, type (`leave` | `wfh`), start and end date (`YYYY-MM-DD`), duration (`full` | `first_half` | `second_half`; a half day only when start = end), reason (required), the admin it was sent to, status (`pending` | `approved` | `rejected`), reject reason, created / decided timestamps, decided by.
- **Employee** (`leave.request`, employees only): `GET /leave-requests/admins` (the active admins of their company: the "send to" list), `POST /leave-requests`, `GET /leave-requests/mine?status=`, `DELETE /leave-requests/{id}` (cancel their own while pending; the request is removed).
- **Admin** (`leave.review`): `GET /leave-requests?status=&company_id=` (only requests sent to them), `POST /leave-requests/{id}/approve`, `POST /leave-requests/{id}/reject` (reason required). Only the admin a request was sent to can decide it, and only while it is pending.
- **Rules.** End date is not before the start date; a start date in the past is refused (today is fine); a request cannot overlap another pending or approved request of the same employee (the first and second half of the same day do not overlap); the admin must be an active admin of the employee's company; the employee needs a company.
- **Notifications** (`notify()`, so the bell, the live socket and Web Push): a new request tells the chosen admin; approving or rejecting tells the employee, and a rejection carries the reason. Links point to `/admin/leave-requests` (admin screen, to be built) and `/app/leave-requests` (the employee page: calendar, form, My requests, decision popups).
- **Not wired yet:** an approved request does not change the employee's daily status or the calendar.

## Mobile (phones and tablets; admin, employee and client share it)

**The rule: desktop stays exactly as it is.** Every mobile style sits inside a small-screen breakpoint (Tailwind `max-md:` / `md:hidden`, or an `@media (max-width: ...)` block in `src/index.css`). Nothing is changed for 1024px and up. Check desktop before and after any mobile change.

- **Breakpoints.** Phone: under 768px. Tablet: 768-1023px. Desktop: 1024px and up. They match Tailwind `md` and `lg`. In code use `useBreakpoint()` / `useIsPhone()` (`src/hooks/useBreakpoint.ts`); in markup prefer the Tailwind variants so there is no flash.
- **Viewport.** `viewport-fit=cover` in `index.html`; fixed bars add `env(safe-area-inset-*)` padding so nothing hides under the notch or the home bar. No horizontal page scroll anywhere (`overflow-x: clip` on `html, body`; wide content scrolls inside its own box).
- **Navigation (phone).** The menu button in the top bar opens `PhoneDrawer`: a dark panel on the left edge (up to 300px, 84% of the screen at most, rounded, with a margin and the safe areas). Top: workspace logo and name, the user's name and a close button; then the project switcher (where the role has one); then every place as a full-width 48px row (icon, full name, count badge), a divider, then the rest. The active place is lavender. It slides in over a dimmed page; tapping outside, swiping left, Esc or choosing a place closes it. There is no bottom bar on phones (`PhoneTabBar` is kept in the code but not mounted).
- **Navigation (tablet).** 768px and up shows the same left rail as the desktop (`SideNav`, lavender active tab, what does not fit collapses into its More popover). The top bar then has no menu button, and the page leaves 108px on the left for the rail (plus the left safe-area inset). The old tablet drawer (`NavDrawer`) and bottom bar (`BottomTabBar`) are gone.
- **Top bar (phone).** Only: logo, timer chip (task and live time; tap opens a sheet to pause, resume or open the task), notifications, profile. The date, today's status and Search move into the profile menu. Focus mode and the menu button are not shown on phones.
- **Tap targets.** At least 44px high (and 44px wide for icon-only buttons), on phones, on tablets and on any touch screen at any width (`@media (max-width: 1023px), (pointer: coarse)`, so an iPad held sideways gets them too while a mouse desktop is unchanged). Switches and checkboxes keep their size (a switch's touch area grows invisibly).
- **Inputs.** 16px text in every input, textarea and select, so iOS does not zoom.
- **Popups.** `Modal` is a bottom sheet on phones (full width, rounded top, scrolls inside, safe-area padding); `Drawer` is full width. Menus and pickers (`role="menu"`, `role="listbox"`) fit the screen (max 70% of the height) and scroll inside. Use `BottomSheet` for new phone-only panels. `FilterPill` options and the Tasks "Filters" panel open as a `BottomSheet` on phones (Tasks Filters also on tablets); on a tablet `BottomSheet` is a centred 560px card just above the bottom edge. Grid cells and the items of a wrapping row may shrink below their content (`:where(.grid) > *`, `:where(.flex-wrap) > *` in `index.css`), so one long name can never stretch a column past the screen.
- **Touch.** No tooltips on touch screens (`hover: none`); nothing may depend on hover. `touch-action: manipulation` removes the double-tap delay.
- **Later phases** cover each screen (tables, boards, chat, calendar) one by one; this phase only sets the shared rules and the shell.
- **Chat (phone).** The chat list is the page; opening a chat covers the screen (z-60, over the tab bar) with a back button. Its height follows the visual viewport (`useKeyboardViewport`), so the message box stays just above the keyboard. The formatting toolbar is behind the "Aa" button. Files, voice notes and approval cards never exceed the message column.
- **File preview (phone).** Full screen. Swipe sideways for the next or previous file; pinch to zoom an image.
- **Touch gestures.** `useLongPress` (500 ms, cancelled by moving) opens an item's action menu: a message's menu, and for a task row a sheet with Open, Start/Pause timer, Fix and resubmit. `PullToRefresh` reloads a list pulled down from its top (task list, chat list). Both are touch-only; mouse behaviour is unchanged.
- **Pickers.** The Assets (attach) menu is a full-width panel along the bottom edge on phones (max 70% of the height, scrolls inside).
- **Cards (phone).** Card grids (KPI, projects, subfolders, tasks, office board, reviews, deliverables) are 2 per row, with a tighter gap and smaller padding and text; text truncates. Wide content (charts, chat lists, forms, long posts) stays 1 per row. Only below 640px (`max-sm:`); larger sizes keep their own columns. **Tablet:** KPI rows are 3 or 4 across (`md:grid-cols-3/4`), folder and project cards 3 across. Tables marked `tm-stack` (Employees, Daily tasks, Month summary, Assets, Email log, report tables) become one card per row on phones, with each column's name beside its value.

## Password reset (admins and employees)
- Login > "Forgot password?" asks for an email and always answers the same, whether or not the account exists (clients and inactive accounts get no email).
- The emailed link holds a one-time token (stored hashed), valid 30 minutes; a new request cancels the old link; max 3 requests per email per hour (counted for unknown addresses too).
- `/reset-password/:token`: new + confirm password with show/hide and live rules (8+ characters, a letter, a number). An expired, used or replaced link shows a page with "Send a new link".
- A reset signs the person out on every device, and a "Your password was changed" email goes out (also after a change in Settings or a temporary password).
- Admin, Team > person menu: "Send reset link", and "Set temporary password" (the person must change it at their next sign-in). Both exist only for active admins and employees other than yourself.

## Morning summary email (admins and employees)
- 9:30 AM IST, one email per person, only when there is something: tasks due today, overdue tasks, reviews waiting for them, meetings today, and for admins the leave requests waiting for them. Each item links to its page; long lists are cut with a "+N more" link.
- Nothing to show means no email. At most one per person per day, even after a restart. Clients and inactive accounts never get it.
- On by default; Settings > Notifications > "Morning summary email" turns it off (`notif_prefs.daily_email`). The in-app "Your day" notification is separate.


## Daily status reminder email (employees and heads)
- Three emails (type `status_reminder` in the Email log) plus the same in-app notification (bell and live popup) to every active **employee** (heads are employees; never admins or clients) who has not set today's status: at **working-day start + 15 min, + 1 hour and + 2 hours**.
- The start time is **Settings > Workspace > working day start** (`workspace.work_start`), read fresh on every run, never hardcoded or cached, in the workspace timezone (`TIMEZONE`, IST). Start 10:00 gives 10:15, 11:00, 12:00; start 9:30 gives 9:45, 10:30, 11:30. A change by an admin applies to the next reminder.
- Skipped: weekly offs, holidays that apply to the person's company, and full days of approved leave. The system's own default "Absent" (made at midnight, never touched by the person) does not count as having set a status; any status the person sets stops the remaining reminders at once.
- Copy: 1 "Good morning, set your status for today"; 2 "You haven't set your status yet"; 3 "Last reminder: you're marked Absent until you set your status". Each has a **Set my status** button to `/app/dashboard?status=open`, which opens the status picker (the notification opens the same link).
- A job checks every minute (cheap when nothing is due). Which reminder went to whom is stored in `status_reminders_sent` (user_id, date, step; unique), so a restart or a second server never sends one twice. A reminder more than 20 minutes late (server was down) is skipped rather than sent as a surprise. Code: `services/status_reminders.py`.

## Fix rules

Follow these for every fix batch.

- Find the root cause before fixing. No patch-over fixes. Check whether the same bug exists elsewhere and fix it there too (or say why not).
- Log each fix in `BUGS.md`: bug, root cause, fix, prevention.
- Role and permission rules are enforced in the backend. Restricted fields are stripped from API responses, not just hidden in the UI.
- Workspace hours and days come only from Settings > Workspace. The timezone is Asia/Kolkata.
- Live updates come from socket events, never polling or a manual refresh.
- UI changes are visual only. Never remove a feature. Keep the design system.
- No unit tests for now.

### Late / early minutes are admin-only

How early or late someone logged in against the workspace start time is shown to admins only. `StatusOut.late_minutes` and `TodayRow.late_minutes` are filled for admin viewers only; the monthly report for a non-admin goes through `without_lateness()` (no `late_minutes`, `late_count` or `work_start`), and its PDF has no "vs start time" column and no "late" count.

### Email log (Settings > Email, admin only)

A collapsible card. `GET /email/log` takes `q` (recipient, subject or error), `status`, `type`, `limit` and `skip`, and returns `total` for the filters plus the known `types`. Times are shown in IST. Rows are added and changed live: the server sends `email:log` to every admin's socket and the open card reloads.

### Connected apps

Google's built-in "Holidays in <country>" calendars are never listed or synced; holidays come only from Settings > Workspace.

### Bookings (Batch B)

- **Who is in a meeting.** The host, the organizer (whoever booked it) and every guest who has a Task Manager account (`Booking.involves`). Only they, and admins, see the title, note, guests and Join Meet link; everyone else sees "Busy". A person's own calendar also lists the meetings they organized or were invited to on other people's calendars. `GET /bookings/mine` and the reminders use the same rule. Guests added by email who are on Task Manager are linked to their account (a startup backfill, `migrate_booking_guests`, fixes older bookings).
- **When a host can be booked** (`bookable_spans`, read fresh on every call, so a change in Settings > Workspace applies at once): inside the workspace start and end time, on a working day for the host's company (not a weekly off or holiday), and not in the half they are off (a half day, or approved half-day leave). `GET /bookings/availability` returns only those start times with a `note`; `POST /bookings` answers 422 for anything outside them. The page never decides what can be booked.
- **Slot colours** (with a small legend): Past (greyed, not clickable), Booked by others, My bookings, Available.

### Half days (Batch B)

The two halves are the workspace hours split in the middle (Settings > Workspace): 10:00-17:00 gives First half 10:00 AM - 1:30 PM and Second half 1:30 PM - 5:00 PM. `half` on a half day is the half the person *works*; the other half is their time off. The split lives in `app/services/halves.py` and `src/features/workspace/halfDay.ts`; the backend no longer uses a fixed 1 pm lunch hour or a fixed 09:00 opening. The half buttons (status popup, admin edit), the labels on calendars, Team attendance, the dashboard drawer, the monthly report (page and PDF), leave requests (form, lists and emails), Working now, the daily status reminder and booking availability all use it.

### Reviews and tasks with several assignees (Batch C)

- **A submission goes only to the reviewer it was sent to.** The notification, the email, the "To review" queue, its badge count and the right to decide are all that one person's. An admin gets no notification or queue item, and cannot decide it, unless they were picked. `task.review` is `approver_id == user.id` (and a head or admin).
- **Send for re-work (Review > Decided).** On an approved round its reviewer (never one of the task's assignees, and not on work that was completed without review) can send it back with a required reason: that assignee's part goes back to In progress (99%), they are told, and the round keeps the history (it reads "Re-work"; what the approval said is kept). Until that assignee submits again, the reviewer can change it back to Approved. `POST /reviews/{id}/rework`, `POST /reviews/{id}/undo-rework`.
- **Several assignees.** `Task.assignee_ids` lists everyone; `assignee_id` stays as the first. With more than one, each person has their own status, progress, timer and submissions (`Task.assignments`, `TimeLog.user_id`, `TaskReview.submitted_by`); the reviewer reviews each person's submission; the task's own status is worked out from theirs (`combined_status`) and is Done only when everyone is approved. A person sees their own status on the task; everyone else sees the task's. Cards show an avatar stack and "2/3 done". Create: employees can only pick themselves, heads their subfolder's people, admins anyone. Editing can add and remove people (a person with a pending submission cannot be removed). A task with one assignee behaves exactly as before: its own status is the person's.
- **Older tasks.** The startup migration `migrate_task_assignees` gives each the list `[assignee_id]`. Nothing else about them changes.
- **Live timers.** Starting, pausing or stopping a timer sends `task_timer` and `presence` to the task's people, the subfolder's viewers and every admin. Open screens (Working now, the admin dashboard's running count, task lists, subfolders) refetch on those events and when the socket reconnects. Nothing polls.

### Uploads, chat and blocking (Batch D)

- **Uploads are kept in MongoDB (GridFS), not on the server's disk.** `STORAGE_BACKEND` is `gridfs` in production (`render.yaml` sets it) and `local` in development and tests. A file is stored under a stable key (`File.storage_key`) and served through `/files/{id}/download`, which is the address everything stores; nothing in the app keeps an expiring link. A copy on disk is only a cache and is fetched again from the database whenever it is missing. At startup `migrate_uploads` copies whatever is still on the old disk into the database; a sticker or GIF whose bytes were lost is fetched again from Giphy (its address is kept on the file). A photo that only ever lived on the wiped disk cannot be recovered: its owner uploads it again.
- **Stickers and GIFs are sent by their Giphy address** (`ChatMessage.gif`, an image message with no file): nothing is downloaded or uploaded, the message shows at once from the outbox, the picker and the message use Giphy's WebP renditions, images load lazily and the browser caches them. Only Giphy's own addresses are accepted.
- **Ticks:** sent = one grey tick, delivered = two grey ticks, read = two bold blue ticks, on a card-coloured chip so they read on every palette and in dark mode; the tooltip says which.
- **Chat list preview:** the newest reaction after the last message shows as "Rahul reacted 👍 to “…”" (`ChatGroup.last_reaction`); taking the reaction back removes it.
- **Calendar hours (Settings, admins and employees):** sets of days, each with one or more time ranges (e.g. Mon-Wed 10-1 and 2-6, Thu-Fri 11-7). A day in no set is a day off. Gaps between ranges cannot be booked; half days still split between the first start and the last end.
- **Assets Dump, Google:** "From Google" adds a Drive file, Doc or Sheet (picked or new) as a link; the file stays in Google and its sharing there decides who can open it.
- **Calendar days:** the month shows each day's meetings under the status. Clicking a date opens it full screen as a scrolling timeline: all booked times, with title, people, note and Join only for those in the meeting (and admins); everyone else sees "Booked" and the time. A free time on the timeline can be booked from there.
- **Reactions (like WhatsApp):** any emoji, one per person per message (a new one replaces the old). Six quick ones and "+" for the rest in the message menu, where mine can also be removed. Tapping the pill under a message lists who reacted; tapping your own row removes it.
- **Typing:** the indicator shows the typers' avatars, bouncing dots and who (first names) in the chat header, the chat list and the quick-reply panel.
- **Blocking (chat only; tasks and projects are never touched).** Block a person: you receive nothing from them (no live message, notification, list entry or unread count), and in a one-to-one chat neither of you can write. An admin cannot be blocked, and you cannot block yourself. Block a group: you leave it and nobody can add you back, or let you in with an invite, until you unblock it. Unblock both in Settings > Blocked. `PUT/DELETE /chat/blocks/users/{id}` and `/chat/blocks/groups/{id}`.
- **Editing a message:** the sender, for 5 minutes (`EDIT_WINDOW` in the backend decides; the page only hides the button), marked "Edited", live for everyone.
- **Unread numbers.** The Chats icon (rail, phone menu, floating button) counts **chats** with something unread, one each; each row in the chat list shows how many unread **messages** that chat has.
- **Floating chat button** on every page except Chat, for every role: unread count, the latest chats, a quick reply and "Open full chat". On a phone it sits above the tab bar and the panel fills the width.

### Performance, one active tab, sign-in history (Batch E)

- **Admin dashboard.** It no longer reads every task. The task numbers (running, finished, total) come from the server's counted summary (`GET /dashboard/admin`), which the tiles below share (one request, cached), and which refreshes on timer events, not on a timer. `/tasks/counts` is counted by the database, all views at once. Pages are loaded on demand (already so) and the lists have the indexes they sort and filter on.
- **One active tab per browser and person** (`BroadcastChannel`, `useActiveTabStore`). A tab that opens takes over; the tabs that were open show "Open in another tab" with **Use here**, and stop the live connection (so no notifications, sounds or popups), the one-second clocks and the tab title timer. Pressing Use here makes that tab the active one and the other waits.
- **Security (Settings > Security, everyone's own).** Where I am signed in: browser and system logos, device kind, IP address and roughly where it is, when I signed in, last active, a "This device" tag; log out one device or all the others (`GET /auth/sessions`, `DELETE /auth/sessions/{id}`, `POST /auth/sessions/logout-others`). Every sign-in is recorded and kept (ending one only marks it ended); the last twenty ended ones are listed as recent sign-ins. Nobody sees another person's list here. Admins also get everyone's sign-ins below (Sign out / Everywhere, as before). The address is the real client's (Cloudflare / forwarded headers); its place is looked up with `GEOIP_URL` (empty = the address only; the lookup runs after the sign-in answers and never blocks it).

### Opening and downloading attachments

`GET /files/{id}/link` (same access rules as reading) gives a one-hour signed address, `/files/{id}/open`, that the browser loads by itself: pictures, PDFs, video and audio show as they arrive and downloads start at once. Only those types are ever shown in the page; everything else is saved. Like the Assets Dump address, it keeps working until it expires.

### Assets Dump (Batch F)
- **One place:** the Assets Dump tab is on the project only (not on subfolders). Each item still belongs to a subfolder, picked when adding. Tags can no longer be entered.

A tab in every project (it shows all the subfolders the viewer can open), separate from requirements and deliverables: raw files and links that may be needed later (old footage, shoot files, brand files, references), so laptops can be cleared.

- **What an item is** (`Asset`): name, type (video, image, audio, document, design, archive, link, other), tags, note, uploaded by, date, size, and the folder it came from when a whole folder was dropped. The database keeps these facts only.
- **Where the bytes go.** To the uploader's Google Drive when it is connected, in folders made on the first upload: `Project / Subfolder / Assets Dump` (and the dropped folder's own sub-folders under it). When Drive is not connected they go to persistent storage (MongoDB, see Batch D), limited to `ASSET_STORAGE_MAX_MB` (200 MB) per file; the biggest file with Drive is `ASSET_MAX_MB` (5 GB). Links are kept as an address.
- **Uploads come in pieces** (8 MB at a time, `POST /assets/uploads`, `PUT /assets/uploads/{id}?offset=`): large files work, the progress card can pause, resume and cancel, and an interrupted file carries on from what arrived. Files and whole folders can be dragged in.
- **Reading is through the app, not through Drive sharing.** `GET /assets/{id}/file` (a signed, one-hour address made when the list is read) streams the file from Drive using the uploader's connection, or from storage, with range support so video and audio play. So who can see or download an item is decided by the project's own rules. The cost: if the uploader disconnects Google, their Drive files cannot be opened until they reconnect (the viewers are told so).
- **Who:** the subfolder's members and heads and admins upload and see (`asset.view`, `asset.add`); only the uploader, a head of the subfolder or an admin edits or deletes (`asset.delete`). Staff only.
- **Delete** moves the item to the 30-day Trash (an admin restores it from Settings > Trash); when it is purged for good its stored file, and its Drive copy, are removed. Deleting a subfolder or project takes its assets with it into the same trash item.
- **Screen:** grid or list, search (name, tag, note, folder), filters for type, tag and uploader, sorting, preview (image, video, audio, PDF), download, copy link, storage used and item count. It updates live when anyone adds, edits or deletes, and the team is told once per burst of uploads.
Client portal: see CLIENT_SPEC.md

### Client portal, phase C1 (access, invites, privacy, shell)
- **Clients belong to no company of ours** (`client_company` is free text); both invite paths create them that way. Accounts made earlier are unchanged.
- **Project invites:** Project > Clients tab (`client.manage`: admins and the heads of any subfolder). A link good for 7 days; only its hash is kept, so it is shown when made and on Resend. Not emailed yet. Admin > Clients lists every client and removes access.
- **Access:** `Project.client_ids` is the live list; `project_clients` keeps status and history. Removing takes a client off the project and its linked chats at once, and an old chat link cannot undo it. `services/clients.py` is the only place that changes either.
- **Privacy:** clients are refused (403) on every API route not listed in `core/client_gate.py`; what a listed route returns is filtered with `can_client_access` (core/permissions.py). A new client endpoint needs both.
- **Hide from client:** `client_visible` on subfolders (admins and that subfolder's heads) and tasks (whoever may edit the task). `client_visible` is off for new subfolders and tasks ("Hide from client" starts on) until someone switches it; older records keep their setting.
- **Shell:** rail order Overview, Approvals, Chats, Requirements, Deliverables, Work, Calendar, Subfolders, Settings (Book a meeting under More); project switcher when there is more than one project. Work, Calendar and Subfolders are empty until later phases.

### Client portal, phase C2 (Overview, Subfolders, Work; read-only)
- Endpoints (clients only, all filtered with `can_client_access`; another project or a hidden item is a 404): `GET /portal/projects/{id}/overview?subfolder_id=`, `/subfolders`, `/tasks`, `GET /portal/subfolders/{id}`, `GET /portal/tasks/{id}`. Their shapes (`schemas/client_work.py`) are separate from the team's and carry no timer, checklist, priority, review or comment fields; people are name and photo.
- States: `todo` = Pending, `approved` = Completed, everything else = In progress. No "Overdue" for clients.
- A task's deliverables are the files of its finally approved submission(s); those are the only task files a client can open. Earlier rounds, briefs and feedback files stay closed.
- Until later phases: "Waiting for your approval" counts chat approvals (chats linked to this project, or to none); task approval history and the "Waiting for you" badge come with C3; requirement counts are read from linked tasks (statuses are C4); Calendar is C5.
- Recent activity is built from tasks added/completed, requirements added and deliverables reaching their last stage; team logs and comments are never read into it.

## AI apps (MCP), read only

See MCP_SPEC.md. Built: the server (sections 1 and 2), the read-only tools (4), personal access tokens (3B) and the settings screens. Not built yet: OAuth sign-in (3A), so claude.ai and ChatGPT cannot connect.

- `/mcp` (outside `/api/v1`), Streamable HTTP, stateless, `Authorization: Bearer tm_pat_...`. A token works only there. Code: `backend/app/mcp_server/`.
- Each tool calls the app's own GET endpoints inside the server as that person, so permissions, the client gate and serializers are the app's own, and keeps only listed fields. Never signed file links.
- MCP never changes app data: while a tool reads, nothing is filled in (Absent days, monthly report snapshots, the first workspace record). Only the access log and a token's "last used" are written.
- "My time log" and "tracked today" show only sessions on tasks the person can still open.
- Off until an admin turns it on (Settings > Workspace settings), with a switch per role. 60 tool calls a minute per person. The access log is kept 90 days; only admins see it.
- Tokens: hashed, shown once, 30 / 90 days or no expiry, at most 20. All are revoked by a password change or reset, a temporary password, "sign out everywhere" (own or by an admin) and deactivating or deleting the account.
- Settings > AI & MCP (all roles): server address, setup steps, tokens.
