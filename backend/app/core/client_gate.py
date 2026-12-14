"""Clients are shut out of the API unless a route is listed here.

`get_current_user` calls `check` for every signed-in request, so a team route (including one added later) answers 403 to a client
without having to remember it. A listed route is only *reachable*: what comes back is still filtered per project, subfolder and
task with `can_client_access` (core/permissions.py) and the routes' own membership rules.
"""
from fastapi import HTTPException, Request, status

PREFIX = "/api/v1"

# (methods, path prefix): everything under it is open to clients, subject to the route's own rules.
_AREAS: tuple[tuple[str, str], ...] = (
    ("*", "/auth/"),
    ("*", "/me/"),
    ("*", "/notifications"),
    ("*", "/push/"),
    ("*", "/files"),
    ("*", "/chat/"),  # members of the group only; clients can't create groups or add people
    ("*", "/invites/"),
    ("*", "/client-invites/join"),
    ("GET", "/portal/"),
    ("*", "/themes"),
)

# Single routes: (method, route template).
_ROUTES: frozenset[tuple[str, str]] = frozenset(
    {
        ("POST", "/portal/approvals/{review_id}/answer"),
        ("POST", "/portal/approvals/{review_id}/rework"),
        ("POST", "/portal/deliverables/seen"),
        ("POST", "/portal/subfolders/{subfolder_id}/changes"),
        # Their own Google for attaching files: Drive, Docs and Sheets only.
        ("GET", "/integrations"),
        ("POST", "/integrations/{provider_key}/connect"),
        ("DELETE", "/integrations/{provider_key}"),
        ("GET", "/integrations/google/drive/files"),
        ("POST", "/integrations/google/drive/attach"),
        ("POST", "/integrations/google/drive/create"),
        ("GET", "/meeting-requests"),
        ("POST", "/meeting-requests"),
        ("POST", "/meeting-requests/{request_id}/accept"),
        ("DELETE", "/meeting-requests/{request_id}"),
        ("GET", "/projects/{project_id}/requirements"),
        ("POST", "/projects/{project_id}/requirements"),
        ("GET", "/requirements/{requirement_id}"),
        ("PATCH", "/requirements/{requirement_id}"),
        ("DELETE", "/requirements/{requirement_id}"),  # their own only
        ("POST", "/requirements/{requirement_id}/comments"),
        ("GET", "/bookings"),
        ("GET", "/bookings/mine"),
        ("GET", "/bookings/availability"),
        ("POST", "/bookings"),
        ("GET", "/bookings/{booking_id}/responses"),
        ("DELETE", "/bookings/{booking_id}"),
        ("GET", "/users/{user_id}/profile"),
        ("GET", "/subfolders/{subfolder_id}/deliverables"),
        ("GET", "/workspace"),
        ("GET", "/companies"),
        ("GET", "/festival/active"),
        ("GET", "/celebrations/today"),  # always empty for a client
        ("GET", "/reviews/pending-count"),  # always 0 for a client
        ("GET", "/tasks/unseen-count"),  # always 0 for a client
    }
)


def allowed(method: str, template: str) -> bool:
    path = template.removeprefix(PREFIX)
    if (method, path) in _ROUTES:
        return True
    return any(m in ("*", method) and (path.startswith(prefix) or path == prefix.rstrip("/")) for m, prefix in _AREAS)


def check(request: Request) -> None:
    """403 for a client on any route that is not listed."""
    route = request.scope.get("route")
    template = getattr(route, "path", None) or request.url.path
    method = "GET" if request.method == "HEAD" else request.method
    if not allowed(method, template):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Insufficient permissions")
