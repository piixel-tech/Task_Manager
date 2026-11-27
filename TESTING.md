# TESTING.md — Unit testing plan for Task Manager

Source of truth for how the app SHOULD behave: `SPEC.md`.
Work one step at a time. Only do the step you are asked to do.

---

## RULES (apply to every step)

1. **Test steps never change app code.** Only add/edit files inside `backend/tests/` (and test config like `pytest.ini`, `requirements-dev.txt`, frontend `*.test.jsx`). If something can't be tested without changing app code, write it in TEST_REPORT.md instead.
2. **Never touch the real database.** Localhost and Render share one MongoDB, so tests must use a separate database whose name ends in `_test`. `conftest.py` must STOP immediately if the DB name does not end in `_test`. Clear the test DB after each test run.
3. **Never call real outside services.** Mock Google (Calendar, Drive, Meet, Gmail), email/SMTP, Frame.io, and any file storage. Tests must never send a real email, create a real calendar event, or upload a real file.
4. **If code and SPEC.md disagree, don't guess.** Write the test the way SPEC.md says, let it fail, and mark it "spec unclear?" in the report.
5. **Plain-English test names**, e.g. `test_employee_cannot_assign_task_to_someone_else`.
6. **Do NOT fix anything during test steps.** After writing tests, run the FULL suite and add every problem found to `BUGS.md` (never delete earlier entries). Format:

   ```
   # BUGS.md
   ## Summary
   (table: Step | Tests passed | Tests failed — update each step)

   ## Step N — <step name>
   ### BUG-N.1 — <short title>
   - **Severity:** Critical / High / Medium / Low
   - **Type:** Bug / Security / Spec unclear / Error / Missing feature
   - **Test:** <test name>
   - **Expected:** (per SPEC.md)
   - **Actual:**
   - **Where:** <file + function>
   - **Suggested fix:** (plain words, smallest change)
   - **Risk of fix:** what else it could affect
   ```
   Also list anything wrong you notice while reading code, even if no test caught it (mark "Found while reading").
   **Only exception:** if a problem stops the tests from running at all (e.g. login or test setup broken), stop and say so — don't continue the step.
7. **Fix steps (only after all 12 steps):** fix only the BUG IDs named, with the smallest change. No UI/visual changes. Then run the full suite — everything that passed before must still pass. Mark the bug "✅ Fixed" in BUGS.md.
8. Commit after each step on the `testing` branch with a clear message.

---

## STEP 1 — Setup (no real tests yet)

- Add pytest, pytest-asyncio, httpx (and mongomock/motor helpers only if needed) to `backend/requirements-dev.txt`.
- Create `backend/tests/conftest.py` with:
  - The `_test` database safety check (Rule 2)
  - Mocks for all outside services (Rule 3)
  - Test client for the FastAPI app
  - Fake data fixtures: companies **Piixel** and **Unwork**; users: `admin`, `head_a` (head of Subfolder A), `employee_a` (member of Subfolder A), `employee_b` (not in Subfolder A), `employee_unwork` (Unwork only), `client_1`; one project with Subfolder A and Subfolder B
  - Helper to log in as any fixture user and get a token
- One simple test: health check / login works.
- Create `backend/tests/README.md`: how to run tests in plain words.
- Create `BUGS.md` (format in Rule 6).

## STEP 2 — Auth, users, settings
Login/logout, wrong password, tokens, password reset/change, roles, user belongs to one company only, profile/settings, workspace settings (admin only).

## STEP 3 — Projects, subfolders, heads, visibility
Project for Piixel / Unwork / both; admin appoints heads per subfolder; head edits only own subfolders; head can create sibling subfolders; users can't see subfolders they aren't added to; visibility options set by admin/heads; Unwork users can't see Piixel-only projects.

## STEP 4 — Tasks
Create/edit/delete; employee assigns only to self; head assigns to members/heads of own subfolder; timer start/pause/switch (only one running per user); "working now"; checklist; deliverables + stage progress; mid-way changes box; message → task.

## STEP 5 — Submission + head review
Submission goes to the chosen head (not admin); only that head can approve/reject; reject needs reason; correct status changes.

## STEP 6 — Daily status, calendars, bookings, leave/WFH
Present / WFH / Leave / Half day; login time = first status of the day; team attendance (admin); bookings; leave/WFH requests: dates, type, reason, chosen admin, approve/reject with reason, employee cancel.

## STEP 7 — Chat
Group create (all employees); admin sees only chats they're added to; non-members can't read/send; @mentions; scheduled send; search returns only chats you're in; media tab; mute/snooze.

## STEP 8 — Clients
Invite link; client joins only that group; client sees only their own stuff (nothing internal); approval requests: custom button text, reject needs reason, 24h reminder; client requirements list (if built).

## STEP 9 — Notifications, emails, reports, extras
Notification created for the right people only; mute rules; emails go out only for the approved list (password, leave, submission review, morning summary, daily status reminder timing from workspace start time) — all mocked; monthly report (employee sees own, admin sees all, heads none); celebrations; office board; file upload/download permissions.

## STEP 10 — Security sweep
Every API endpoint rejects requests without login; every endpoint checked with the wrong role; no data leaks between Piixel and Unwork; client can't reach internal endpoints; Google integration flows (mocked) and token decrypt errors handled without crashing.

## STEP 11 — Frontend smoke tests (light)
Vitest + React Testing Library (Jest if project isn't on Vite). Only: main pages render without crashing for each role, login form, task card play button, nav "More" menu. No visual changes.

## STEP 12 — Run tests automatically
GitHub Actions workflow: run backend tests (+ frontend tests) on every push and pull request, using a `_test` database from a GitHub secret. Nothing deploys if tests fail.