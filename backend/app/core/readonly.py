"""A switch for "this request must not change anything", set while an AI app (MCP) reads.

Opening a few screens normally fills something in as it goes (Absent days, a finished month's report snapshot, the first workspace
record). Those places ask `read_only()` and leave the database alone when it is on.
"""
from contextvars import ContextVar

READ_ONLY: ContextVar[bool] = ContextVar("tm_read_only", default=False)

# ASGI scope key naming the user an in-process MCP read acts as. Only code in this process can put it there: nothing a caller sends over
# the network ends up as a scope key.
INTERNAL_USER = "tm.internal_user"


def read_only() -> bool:
    return READ_ONLY.get()
