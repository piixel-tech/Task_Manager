"""Encryption at rest for third-party tokens (Fernet).

Two keys come from .env: INTEGRATIONS_FERNET_KEY is the primary and the only one that encrypts; INTEGRATIONS_FERNET_KEY_2 is also
accepted for decrypting (so a key can be rotated without anyone reconnecting). Stored tokens locked with the second key are
re-encrypted with the primary one (see rotation.py). Keys are never generated here: they only ever come from the environment.
"""
import hashlib
from dataclasses import dataclass

from cryptography.fernet import Fernet, InvalidToken, MultiFernet

from app.core.config import settings


class CryptoError(RuntimeError):
    """The key is missing or wrong; the message says what to fix and never contains a secret."""


@dataclass(frozen=True)
class KeyInfo:
    name: str  # the .env name
    role: str  # "primary" (encrypts and decrypts) or "secondary" (decrypts only)
    state: str  # "ok", "missing" or "invalid"
    fingerprint: str | None  # first 8 hex digits of a SHA-256 of the key: safe to show, cannot be turned back into the key


def fingerprint(key: str) -> str:
    h = hashlib.sha256(key.strip().encode()).hexdigest()[:8].upper()
    return f"{h[:4]}-{h[4:]}"


def _valid(key: str) -> bool:
    try:
        Fernet(key.encode())
        return True
    except (ValueError, TypeError):
        return False


def _primary_keys() -> list[str]:
    # A comma list in the first variable is still read (older setups): its first key encrypts.
    return [k.strip() for k in settings.INTEGRATIONS_FERNET_KEY.split(",") if k.strip()]


def key_infos() -> list[KeyInfo]:
    """What is configured, for the startup log and Settings > Email. Never contains a key, only fingerprints."""
    first = _primary_keys()
    second = (settings.INTEGRATIONS_FERNET_KEY_2 or "").strip()

    def info(name: str, role: str, key: str | None) -> KeyInfo:
        if not key:
            return KeyInfo(name, role, "missing", None)
        return KeyInfo(name, role, "ok" if _valid(key) else "invalid", fingerprint(key))

    return [info("INTEGRATIONS_FERNET_KEY", "primary", first[0] if first else None), info("INTEGRATIONS_FERNET_KEY_2", "secondary", second or None)]


def _ordered_keys() -> list[str]:
    keys = _primary_keys()
    if not keys:
        raise CryptoError("INTEGRATIONS_FERNET_KEY is not set in .env")
    second = (settings.INTEGRATIONS_FERNET_KEY_2 or "").strip()
    if second and second not in keys:
        keys.append(second)
    return keys


def _fernets() -> list[Fernet]:
    keys = _ordered_keys()
    if not _valid(keys[0]):
        raise CryptoError("INTEGRATIONS_FERNET_KEY is not a valid Fernet key")
    # A broken extra key must not stop the working ones: it is reported in the log and in Settings, and simply not used.
    return [Fernet(k.encode()) for k in keys if _valid(k)]


def _fernet() -> MultiFernet:
    return MultiFernet(_fernets())


def encrypt(plain: str) -> str:
    """Always with the primary key."""
    return _fernet().encrypt(plain.encode()).decode()


def decrypt(cipher: str) -> str:
    return decrypt_checked(cipher)[0]


def decrypt_checked(cipher: str) -> tuple[str, bool]:
    """(plain text, whether it was locked with a key other than the primary, so it should be re-encrypted)."""
    fernets = _fernets()
    for i, f in enumerate(fernets):
        try:
            return f.decrypt(cipher.encode()).decode(), i > 0
        except InvalidToken:
            continue
    raise CryptoError("A stored token can't be decrypted with INTEGRATIONS_FERNET_KEY or INTEGRATIONS_FERNET_KEY_2")


def key_is_valid() -> bool:
    try:
        _fernets()
        return True
    except CryptoError:
        return False
