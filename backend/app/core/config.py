from pydantic import AliasChoices, Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    # MONGODB_URI is the name to use on Render; MONGO_URL is still accepted so existing .env files keep working.
    MONGO_URL: str = Field(validation_alias=AliasChoices("MONGODB_URI", "MONGO_URL"))
    DB_NAME: str = "task_manager"
    CORS_ORIGINS: list[str] = []  # optional extra allowed origins (JSON list); FRONTEND_URL is always allowed

    JWT_SECRET: str
    JWT_ALGORITHM: str = "HS256"
    ACCESS_TOKEN_MINUTES: int = 30
    REFRESH_TOKEN_DAYS: int = 7

    TIMEZONE: str = "Asia/Kolkata"  # what "today" means for daily status
    SCHEDULER_ENABLED: bool = True
    WORK_START_HOUR: int = 9  # local hours (TIMEZONE) that count as bookable
    WORK_END_HOUR: int = 18
    REMINDER_HOUR: int = 9  # local hour (TIMEZONE) when the daily task reminders go out
    ENVIRONMENT: str = "development"  # dev-only routes are disabled for anything else

    UPLOAD_DIR: str = "uploads"
    # Where uploads are kept: "gridfs" (MongoDB, survives restarts and deploys) or "local" (a folder on the server's disk). Empty = gridfs in
    # production, local otherwise. Never rely on "local" on a host whose disk is wiped on restart (Render).
    STORAGE_BACKEND: str = ""
    MAX_UPLOAD_MB: int = 25
    # Assets Dump (raw files that may be needed later): the biggest file, in MB. Files go to the uploader's Google Drive; without Drive they
    # go to persistent storage, which takes smaller ones.
    ASSET_MAX_MB: int = 5120
    ASSET_STORAGE_MAX_MB: int = 200
    # Where a sign-in's address is looked up to show roughly where it was ("{ip}" is replaced). Empty = no lookup: only the address is kept.
    GEOIP_URL: str = "https://ipwho.is/{ip}"
    GIPHY_API_KEY: str = ""  # the chat's sticker and GIF picker (https://developers.giphy.com); empty = the picker says it is not set up

    # --- Integrations (see backend/README.md > Google Calendar) ---
    # Fernet key(s) that encrypt third-party tokens at rest. Comma-separated: the first encrypts, all can decrypt (key rotation).
    # Generate one with:  python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
    INTEGRATIONS_FERNET_KEY: str = ""  # primary: the only key that encrypts
    INTEGRATIONS_FERNET_KEY_2: str = ""  # optional second key, accepted for decrypting; tokens under it are moved to the primary key. Never auto-generated.
    FRONTEND_URL: str = "http://localhost:5173"  # where the OAuth callback sends the browser back to
    # Google keys are per company, GOOGLE_<COMPANY>_CLIENT_ID / _CLIENT_SECRET / _API_KEY (see integrations/google/credentials.py).
    # Must match an "Authorized redirect URI" in Google Cloud exactly.
    GOOGLE_REDIRECT_URI: str = "http://localhost:8000/api/v1/integrations/google/callback"
    GOOGLE_SYNC_MINUTES: int = 5
    # Emails are sent through the Gmail API (no SMTP). The sender mailbox is connected under Settings > Email with the OAuth app of
    # EMAIL_OAUTH_COMPANY (GOOGLE_<COMPANY>_CLIENT_ID / _CLIENT_SECRET). EMAIL_REDIRECT_URI must match Google Cloud exactly.
    EMAIL_OAUTH_COMPANY: str = "Piixel"
    EMAIL_REDIRECT_URI: str = "http://localhost:8000/api/v1/email/callback"
    # Google push notifications: needs a public HTTPS URL for this API (no localhost). Off by default; polling keeps working either way.
    GOOGLE_PUSH_ENABLED: bool = False
    PUBLIC_BASE_URL: str = ""  # e.g. https://tm.example.com  (the webhook is PUBLIC_BASE_URL/api/v1/integrations/google/webhook)

    # Frame.io V4 (Adobe IMS OAuth). One Adobe Developer Console project; the redirect URI must match it exactly.
    FRAMEIO_CLIENT_ID: str = ""
    FRAMEIO_CLIENT_SECRET: str = ""
    FRAMEIO_REDIRECT_URI: str = "http://localhost:8000/api/v1/integrations/frameio/callback"

    # Web Push (notifications while the tab is closed). Generate the pair with:  python -m scripts.generate_vapid
    VAPID_PUBLIC_KEY: str = ""
    VAPID_PRIVATE_KEY: str = ""
    VAPID_SUBJECT: str = "mailto:admin@example.com"  # a contact the push services can reach: mailto:you@company.com or an https URL

    ADMIN_EMAIL: str | None = None
    ADMIN_PASSWORD: str | None = None
    SEED_COMPANIES: str = "Piixel,Unwork"  # comma-separated; the admin is created in the first one

    @property
    def cors_allow_origins(self) -> list[str]:
        origins = [self.FRONTEND_URL, *self.CORS_ORIGINS]
        return list(dict.fromkeys(o.strip().rstrip("/") for o in origins if o.strip()))


settings = Settings()
