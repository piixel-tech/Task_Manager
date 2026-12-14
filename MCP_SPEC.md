# MCP SPEC – connect AI apps to Task Manager

Lets any AI app that supports MCP (claude.ai, Claude Desktop, Claude Code, ChatGPT, Cursor, etc.) read the Task Manager on behalf of a logged-in user. Read with SPEC.md and CLIENT_SPEC.md.

**Version 1 = READ ONLY.** No tool may create, change or delete anything. Write tools come later in a separate phase.

## 1. Core rules
- Everyone can connect: admin, employee, client.
- The AI acts AS the user: it sees exactly what that user sees in the app, never more. Reuse the same permission checks and serializers as the normal API (including `can_client_access` for clients). Never write new, looser queries for MCP.
- Clients get only client-safe data (CLIENT_SPEC.md section 11 rules apply to MCP too).
- Never return: passwords, tokens, integration secrets, other users' emails/phones (unless the app already shows them to that user), internal fields hidden from that role.
- Every MCP call is logged (user, app name, tool, time) in an "AI access log". Admin can view it.

## 2. Server
- Python MCP SDK (FastMCP), mounted in the existing FastAPI app at `/mcp`, Streamable HTTP transport. Same Render service: `https://piixel-task-api.onrender.com/mcp`.
- Server name "Task Manager", short instructions telling the AI what the tools are for.
- Each tool: clear name, description, typed inputs, `readOnlyHint: true`. Results are compact JSON with limits/pagination (default 20 items, max 50) so AI context isn't flooded.
- Dates in ISO + the workspace timezone (Asia/Kolkata).
- Rate limit per user (e.g. 60 calls/min).

## 3. Login (auth)
Two ways, both map to a real user:

**A. OAuth 2.1 (for claude.ai, ChatGPT and any app with a "Connect"/"Sign in" button)**
- FastAPI acts as the OAuth server for MCP:
  - `/.well-known/oauth-protected-resource` and `/.well-known/oauth-authorization-server` metadata
  - Dynamic client registration (`/oauth/register`) so apps can register themselves
  - `/oauth/authorize` with PKCE → shows our normal login page (password + 2FA if on) → consent screen: "{App name} wants read-only access to your Task Manager account" Allow / Deny
  - `/oauth/token` with short-lived access tokens + refresh tokens, scope `read`
- `/mcp` returns 401 with the correct `WWW-Authenticate` header pointing to the metadata when no/invalid token.
- Redirect URIs from registered clients are validated exactly.

**B. Personal access token (for Claude Code, Cursor, scripts)**
- Settings > **AI & MCP**: "Create token" (name, expiry 30/90 days/never) → shown once, copy button. Stored hashed. Read-only scope.
- Used as `Authorization: Bearer <token>`.

**Settings > AI & MCP page (all roles)**
- Shows the MCP server URL with copy button + short setup steps for Claude, ChatGPT, Claude Code (example command).
- List of connected apps (OAuth) and tokens: name, created, last used, Revoke.
- Admin: Settings > Workspace toggle "Allow AI apps (MCP)" on/off for the whole workspace, and per-role on/off (admin/employee/client). Admin view of the AI access log.

## 4. Read-only tools

### Everyone
| Tool | What it returns |
|---|---|
| `whoami` | my name, role, company (or client company), timezone |
| `list_projects` | projects I can see (+ subfolders I can see) |
| `get_project` | project overview: subfolders, counts by status, progress, team (name + role) |
| `list_tasks` | tasks I can see; filters: project, subfolder, status, assigned to me, due before/after, search text |
| `get_task` | task detail (fields allowed for my role), approval history, comments I can see |
| `list_approvals` | approvals waiting for me / sent by me; status filter |
| `list_deliverables` | deliverables with stage progress; project/subfolder filter |
| `list_requirements` | requirements; project/subfolder/status filter |
| `get_calendar` | my calendar items between two dates (only what my role sees) |
| `search_chats` | search messages in chats I'm a member of (text, chat, date range) |
| `list_unread` | my unread chats with last message preview |
| `list_notifications` | my recent notifications |

### Admin + employee only
| Tool | What it returns |
|---|---|
| `my_timer` | task my timer is on + today's tracked time |
| `my_time_log` | my time logs between two dates |
| `team_status_today` | daily status of people I can see (Present/WFH/Leave/Half day) |
| `my_leave` | my leave/WFH requests and status |
| `list_assets` | asset dump items for a project (name, type, link) |

### Admin only
| Tool | What it returns |
|---|---|
| `working_now` | who is working on what right now |
| `monthly_report_summary` | one employee's month summary (same data as Monthly Report) |
| `team_attendance` | attendance for a date range |
| `pending_leave_requests` | leave/WFH requests waiting for admin |

Tools a role can't use are not listed for that user at all.

## 5. Testing
- Test with MCP Inspector (`npx @modelcontextprotocol/inspector`) on localhost first.
- Then connect for real: claude.ai custom connector (OAuth), ChatGPT connector (OAuth), Claude Code with a token.
- Permission tests: log in as admin, employee, client → each sees only their own data; client can't see hidden subfolders/tasks, timers, attendance; revoked token/app stops working immediately.
- Note: Render free plan sleeps; first call after idle may be slow or time out once.

## 6. Later (not now)
Write tools (create task, comment, start/stop timer, set status, approve/reject, send message), each needing a separate `write` scope and user consent.