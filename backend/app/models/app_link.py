from pydantic import BaseModel, Field


class AppLink(BaseModel):
    """A file in a connected third-party app that a task points at. The name and address come from the app, never from the browser."""

    provider: str  # key in the integrations registry, e.g. "frameio"
    external_id: str  # the app's own id for the file (or the pasted address, for an app with no lookup)
    name: str = ""
    view_url: str = ""
    meta: dict = Field(default_factory=dict)  # app-specific facts (Frame.io: account_id, project_id)
