# Bugs

Each fix: the bug, its root cause, the fix and how it is prevented from coming back. Newest batch first.

## 5 Dec, Batch C (leave, status and calendar)

### C1. Approved leave / WFH did not set the status
- **Cause:** approval only changed the request. Each screen worked the day out for itself: the team calendar added "virtual" leave days (future leave only, never WFH), the dashboard and the popup read the stored status, which did not exist.
- **Fix / prevention:** one function, `attendance.apply_requests`, writes approved requests into `DailyStatus` (marked `source: "request"`). It runs on approval, on cancellation and before anything reads those days; the virtual days are gone. Full leave is closed to the person; WFH and half days can still be changed, and a status they or an admin set is never overwritten or removed. No popup, reminder or email on those days; no login time or lateness until the person sets one.

### C2. Personal working hours
- Settings > Working hours (admins and employees): start, end and day off per weekday, or follow the workspace. Used for free times, booking, the calendar, half-day times and report half labels.
- Absent marking, lateness, reminders and weekly offs still follow the workspace, so nobody can move them by editing their own hours.

## 5 Dec, Batch B (layout)

### B1. The active rail item stuck out of the rail; the calendar spilled off the right
- **Cause:** the active item was a tab deliberately wider than its slot, with two corner cut-outs outside it. On the calendar, a long unbroken string (a link in a Google event's location) ran past its card and widened the whole page.
- **Fix / prevention:** the rail change (a plain pill) was reverted on request, so the original tab design is back; the calendar and meeting requests wrap long words; between tablet and wide desktop the month board comes first and the small cards sit two to a row.

### B2. The icon of a success popup was cut off
- **Cause:** a `Modal` with no header gave its body no top padding.
- **Fix:** the shared modal pads the top itself; the booking ticket scrolls on short screens.

### B3. Half-day options overflowed the Length switch
- **Fix:** the switch says only Full day / First half / Second half; the chosen half's hours (from Settings > Workspace) are written under it.

## 5 Dec, Batch A (chat)

### A1. Opening a chat from the floating button crashed the app
- **Cause:** an effect written as `useEffect(() => el.scrollIntoView(...))` returned what `scrollIntoView` returns, a Promise in newer Chrome; React called it as the clean-up. All 345 effects in `src` were scanned and this was the only one.
- **Fix / prevention:** block body; `RouteError` card on the router (per layout and at the root); a test with a Promise-returning `scrollIntoView`.

### A2 and A4. Reactions did nothing; the message menu was cut off
- **Cause:** the menu lived inside the message row. Past 50 messages rows use `content-visibility`, which clips to the row, so taps on the emoji landed on the next message; below that the message list cut the menu off at the composer.
- **Fix:** one shared `FloatingMenu` (portal, beside the bubble, flips, stays on screen) for every chat pop-up. Reactions show at once and roll back if refused.

### A3. Groups did not say who was typing
- **Cause:** the bubble under the messages was dots only. It now shows faces and names.

### A5. Duplicates after sending or editing
- **Cause found:** in a chat that was never opened, an edit or a second delivery was treated as a new message (counted unread again, preview replaced). A literal second bubble could not be reproduced with one tab.
- **Fix:** `updateMessage` is separate from `upsertMessage`; the chat list knows the newest message's id; the socket echo clears the waiting copy; search, pins and starred update in place.

### A6. Blank lines disappeared
- **Cause:** empty paragraphs had no height on screen; the server's plain text dropped them; a few plain-text places had no `pre-wrap`.

## Batch F

### F1. A place for raw files that may be needed later
- **Not a bug: a new feature.** Built to the Fix rules: the permission rules are in the backend (`asset.view / add / delete`, with the stored copy of a file also hidden from people outside the subfolder), uploads and the list are live over the socket, it is the same shared screen for every role, and there are no unit tests added.
- **Decision to confirm:** files go to the *uploader's* connected Google Drive, because each person connects their own Google account in this app (there is no single company Drive account). Anyone allowed in the subfolder can still open them, through the app. If you want one shared company Drive instead, that is a company-level connection like Frame.io's: a follow-up.
- **Known limits:** if the uploader disconnects Google, their Drive files cannot be opened until they reconnect (and without Drive, only files up to 200 MB can be uploaded). A folder name that already exists in the uploader's Drive but was not made by Task Manager is not reused: Task Manager only sees the folders it created itself.

## Batch E

### E1. The admin panel was slow and glitchy, the employee panel smooth
- **How it was measured:** the browser is not reachable from here, so the server side was measured and the page code read. Times are the best of three calls against the Atlas test database (a few hundred ms of every call is the round trip to Atlas from this machine), with 400 tasks (200 returned per list) and a few timers. React's Profiler was not run; the re-render finding below is from the code.
- **Root causes found:**
  1. **Over-fetching.** On load the admin dashboard fetched the whole task list (200 tasks with descriptions, files and reviews) **twice** (once to count finished tasks, once to count running ones, the second added by an earlier batch). An employee only has their own few tasks.
  2. **Counting by reading.** `/tasks/counts` ran one query per view (seven) and read every task of each into Python. For an admin the "all" views are every task.
  3. **A re-render every second.** "Working now" kept the clock in the section's state, so the whole section and every row re-rendered each second.
  4. **Refetch storms.** The dashboard tiles reloaded on every notification and chat update, each reload being a 300 ms aggregation.
  5. **Sequential lookups** inside the task list, and two missing indexes (`created_by`, `submitted_by`).
- **Fixes:** the dashboard uses the counted summary (no task lists); counts are grouped by the database and run together; Working now ticks only its two numbers through the shared clock and rows are memoised; the tile reloads are debounced and share the cached summary with the header; the two lookups run together; the two indexes added.
- **Before / after (server time, best of 3):**

| Call | Before | After |
| --- | --- | --- |
| Admin `/tasks` (dashboard asked for it twice) | 1463 ms, 439 KB, x2 | not called |
| Admin `/tasks/counts` | 1240 ms | 161 ms |
| Employee `/tasks/counts` | 645 ms | 167 ms |
| `/dashboard/admin` (now the only task data the page needs) | 331 ms, 0.9 KB | 318 ms, 0.9 KB |
| Admin dashboard task data on load | about 2.9 s of list calls, about 880 KB | about 0.3 s, 1 KB |

- **Not changed:** `/tasks` itself (about 1.5 to 1.8 s for 200 tasks): a profile shows it is waiting on the database round trips, not on computing. The Tasks page still loads up to 500 tasks at once; real pagination needs a UI change and is not done. The monthly report page still re-checks every 30 s (there is no server event to listen to yet).
- **Prevention:** a page that needs a number asks the server for the number, not for the list it is counted from.

### E2. The same account in two tabs ran everything twice
- **Fix:** one active tab per browser (see SPEC). Before, both tabs held a live connection, so both played a sound and showed a popup for every notification and both ran their clocks.

### E3. No way to see or end my own sign-ins
- **Root cause:** sessions were recorded, but only an admin could read them, with the proxy's address (not the person's), no device details and no history of ended ones.
- **Fix:** see the SPEC. The real address comes from the proxy headers; the browser, system and device are read from the user agent and saved at sign-in; the place is looked up afterwards. Ended sign-ins stay as history.
- **Privacy note:** with `GEOIP_URL` set (the default), the sign-in's IP address is sent to that service to find the place. Set it empty to turn that off.

## Batch D

### D1. Profile photos, stickers and GIFs said "unavailable" the next day
- **Root cause (confirmed in the code):** every upload was written to the web server's own disk (`LocalStorage`, `uploads/`), and `render.yaml` has no persistent disk, so the host wiped them on each restart and deploy. The database kept the record and the `/files/{id}/download` address, so the app still pointed at a file that was gone ("File is missing from storage"). It was not an expiring signed link: the app never stored one.
- **Fix:** uploads go to MongoDB (GridFS) in production; the disk is only a rebuildable cache; `STORAGE_BACKEND=gridfs` in `render.yaml`. A startup migration moves what is still on the old disk and fetches lost stickers / GIFs again from Giphy. Serving, thumbnails, the report logo and copying a file all go through `local_path`, which fetches from the database when needed.
- **Not recoverable:** photos and attachments that were only on the already-wiped disk. Their owners need to upload them again. A sticker or GIF comes back by itself the first time someone opens it.
- **Prevention:** nothing that must survive is written only to the server's disk. A host change needs only `STORAGE_BACKEND`.

### D2. Stickers and GIFs were slow
- **Root cause:** picking one made the server download the file from Giphy and store it again as a new upload, and the message could not show until that finished.
- **Fix:** the message carries Giphy's id and addresses and is shown at once from the outbox; WebP renditions; lazy loading.

### D3. Ticks were hard to tell apart
- **Fix:** grey for sent and delivered, bold blue for read, on a chip in the card colour, with a tooltip. (A blue tick on a blue palette's bubble used to vanish.)

### D4. The chat list ignored reactions, and typing had no faces or names
- **Fix:** see the SPEC section. A reaction is only a flag on the message, so the group now remembers its newest one.

### D5. No way to block
- **Fix:** see the SPEC section. The rule lives in the backend (`blockers_of`): publishing, notifying, delivery receipts, the message list, unread counts and the list preview all skip a blocked sender, so a client that ignores the setting still gets nothing.

### D6. Editing was allowed for 15 minutes
- **Fix:** 5 minutes, enforced by the backend, with the page's button and text following.

### D7. No quick way to chat from other pages
- **Fix:** the floating chat button (see the SPEC section).

## Batch C

### C1. A submission reached people it was not sent to
- **Bug:** admins had the submission in their review queue (and the nav badge) without being picked.
- **Root cause:** the queue query, `_inbox_scope`, returned every review for an admin (`{}` instead of "mine"), and "who may decide" let any admin decide any review. The notification itself already went only to the chosen reviewer, so the fan-out was the queue and the badge, which read the same query.
- **Fix:** one scope for everybody (`approver_id == me`), used by the list, the count, clear and hide; `task.review` allows only the picked reviewer. The Reviews page text no longer says "every submission".
- **Prevention:** the queue, the count and the permission use the same rule. A reviewer who is away needs someone to be picked instead; admins no longer step in silently.

### C2. Approved work could not be sent back
- **Fix:** Send for re-work with a required reason, and change back to Approved while no new submission exists (see SPEC). The reviewer only: the server returns `can_rework` / `can_undo_rework`, and the endpoints refuse the assignee.
- **Prevention:** the history keeps the original approval so changing it back restores it exactly.

### C3. A task could have only one assignee
- **Root cause:** `assignee_id` was the only person field, and status, progress, the review and "my" queries all assumed one person.
- **Fix:** `assignee_ids` + per-person `assignments` (see SPEC). Everything that looked a person up by `assignee_id` now looks in `assignee_ids` (lists, filters, My Tasks, counts, daily tasks, dashboards, reminders, the monthly report, the Google calendar push, notifications). Where a permission checked the one assignee, it now checks the person themselves when they are one of the assignees (`Task.target_for`).
- **Left as is:** the Daily tasks sheet and the CSV export show the first assignee / all names but one row per task; the task-status filter on lists filters on the task's own status.

### C4. Admin did not see other people's running timers without a refresh
- **Root cause:** the server did send `presence` and `task_timer` to admins (a test proves it). The page did not listen: the admin dashboard's "Tasks running" was fetched once on load and never again; task cards and subfolder lists were kept fresh by a 30-second poll, and Working now by a 60-second one, not by the events; after a socket reconnect nothing refetched, so an event missed while the connection was down stayed missed until the poll.
- **Fix:** the dashboard, Working now, task lists and subfolders refetch on `task_timer` / `presence` and on `socket:reconnected`; both polls are removed (no polling). On the server, one failure while telling the timer's owner can no longer stop the broadcast to everyone else, and admins are always in the audience.
- **Prevention:** a view that shows other people's timers listens for the timer events and the reconnect.

## Batch B

### B1. Organizer could not see their own booking's details or Join button
- **Bug:** guests saw the meeting and Join Meet, the person who organized it did not.
- **Root cause:** "who may see a booking" was spread over three places that disagreed. `_view` treated only the host and the booker as involved (a guest got "Busy"); a calendar lists only the bookings *of the calendar's host*, so a meeting the organizer booked on someone else's calendar was on nobody's page of theirs; and the Meet-ready live update went to the host and organizer but not the guests. Older bookings also held guests who are on Task Manager as a bare email, with no account linked.
- **Fix:** one rule, `Booking.involves` (host, organizer, guests). `_view`, `/bookings/mine`, the dashboard's meetings and the calendar's own view all use it; the live update goes to everyone involved; `migrate_booking_guests` links old guests to their accounts at startup.
- **Prevention:** details are decided in one function on the backend.
- **Not seen:** I could not sign in to reproduce the exact screen, so this is from the code. A Meet link still only exists once the organizer (or host) has Google connected.

### B2. Slot colours
- **Bug:** a slot was either free or struck through; you could not tell past, someone else's booking and your own apart.
- **Root cause:** the page worked out free / not free itself, with one "not free" style.
- **Fix:** past, booked by others, my bookings and available, with a legend. Past, booked and mine cannot be clicked.

### B3. Slots outside work hours, and on holidays and weekly offs
- **Bug:** every half hour of every day was bookable, and the backend accepted any time. A test even asserted "no after-hours limit".
- **Root cause:** the hours were a hardcoded 0-24 in the page, and `availability` and `create_booking` never read Settings > Workspace.
- **Fix:** `bookable_spans` on the backend (hours, working days per company, the host's off half). Both the free times and the booking itself use it, so the page and API cannot disagree. The page asks the server and asks again when the workspace changes (socket `workspace`), or a booking or status changes.
- **Also fixed on the way:** an admin's edit of a day with no login time used a fixed `WORK_START_HOUR` instead of the workspace start.
- **Tests changed:** two existing tests that required the old all-day behaviour now require the new rule.

### B4. Half days had no times and a fixed lunch hour
- **Bug:** First half / Second half had no times, and the default half came from a fixed 1 pm (backend and page), with fixed 09:00 / 13:00 / 18:00 defaults for "present for the remaining hours".
- **Root cause:** the halves were never defined from the workspace hours; each screen had its own text and its own idea of lunch.
- **Fix:** one definition (the middle of the workspace hours) in `halves.py` and `halfDay.ts`, used by the status popup, the admin edit, calendars and Team attendance, the dashboard drawer, Working now, the monthly report page and PDF, leave requests, the status reminder, and booking availability (the half they are off cannot be booked).
- **Prevention:** change the split in one place per side; the two files say they must stay in step.
- **Not done:** the Team attendance PDF only prints "H" for a half day, and the morning summary email lists half-day leave without times.

## Batch A

### A1. The Projects page heading said "Projects"
- **Bug:** the heading had to read "Client Projects".
- **Root cause:** the title is one string in `ProjectsPage` (`PageHeader`). It is a wording change, not a defect.
- **Fix:** heading only. The nav label, breadcrumbs and routes are unchanged.
- **Prevention:** none needed.

### A2. Request Leave button showed a palm tree
- **Bug:** the icon should be an airplane.
- **Root cause:** `LeaveRequestsPage` imported `TreePalm`. The only use of it in the app.
- **Fix:** `PlaneTakeoff`, the icon the Leave nav item already uses.
- **Prevention:** the button and the nav item now share one icon.

### A3. "Holidays in India" listed under Settings > Connected Apps
- **Bug:** the Google card offered "Holidays in India" under "Calendars to sync".
- **Root cause:** it is a Google subscribed calendar (`...#holiday@group.v.calendar.google.com`). We copied Google's whole calendar list into the card, with no rule for calendars we should not offer. If ticked, its events would also be copied in and double the holidays that Settings > Workspace owns.
- **Fix:** backend. `is_holiday_calendar()` drops these calendars when the list is merged (connect and every sync) and from what the API returns, and a sync deletes events already pulled from one. Any country is covered, not just India.
- **Prevention:** one function decides which Google calendars are offered; holidays have one source (Settings > Workspace).

### A4. Mid-way changes card floats and breaks the admin task page layout
- **Bug:** on the task page the Activity card (tabs: Mid-way changes, Comments, Log) sat on top of the layout.
- **Root cause:** the page is the same component for every role (one `AppShell`, one route component). The right column was `lg:sticky lg:top-24 lg:self-start`. A sticky box taller than the screen can never scroll to its own bottom, and it hangs over the page while the left column scrolls under it. The Activity card grows with every change, comment and log line, and admins see the most (every composer, plus the cards they can edit), so they hit it first. Employees with a short card never did.
- **Fix:** the right column is an ordinary grid cell (`lg:col-span-2 lg:self-start`), so it scrolls with the page at every width. Nothing was removed.
- **Prevention:** do not make a box sticky if its height is not bounded. Same pattern, not changed: the Monthly Report side panel (`ReportView`) and the Projects panel (`ProjectsPanel`). Both are bounded today; check them if they grow.
- **Not checked in a browser:** I could not sign in to look at it, so this is from the code.

### A5. Email log was always open, with no search or paging
- **Bug:** a fixed list of the last 50, no search, no filter, no paging; after a test email the page polled with timers.
- **Root cause:** `GET /email/log` only had `limit`/`skip`, and the page re-fetched on `setTimeout` because the server never said when a row changed.
- **Fix:** collapsible card (`EmailLogCard`) with time (IST), recipient, type, status and error; search, status and type filters; pages of 20. The server filters and counts. `services/email.py` sends the `email:log` socket event to admins when a row is added or changes, and the card reloads on it. The timers are gone.
- **Prevention:** anything the server changes in the background announces itself on the socket.

### A6. Late / early minutes were visible to employees
- **Bug:** employees saw "2h late" and similar (dashboard Today overview, calendar and attendance data, monthly report page and PDF). Admin-only.
- **Root cause:** `late_minutes` was computed for every viewer in `status_outs` and the Today list, and in the monthly report (also `late_count` and `work_start`). The report page and PDF fell back to "vs usual login" when there was no start time, which shows the same late / early text. The UI hid nothing; the data was in the response.
- **Fix:** backend. The fields are filled for admins only (`status_outs`, `/today`); a non-admin report goes through `without_lateness()`; the PDF takes `show_late` (no column, no "late" count). Front end: the report page asks `buildSheet` for no late / early for non-admins, drops the "vs" column and the late count.
- **Prevention:** the rule is in the backend. The UI just has less to show.
- **Left as is:** average, earliest and latest login (shown to employees; they are times, not late / early minutes), and task lateness ("Late by 2d" on tasks) which is a different thing.
