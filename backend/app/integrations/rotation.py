"""Move stored tokens from the secondary Fernet key to the primary one, and report the keys at startup."""
import logging

from app.integrations import crypto
from app.models import EmailSender, IntegrationConnection

log = logging.getLogger(__name__)


def log_keys() -> None:
    parts = []
    for k in crypto.key_infos():
        parts.append(f"{k.name} ({k.role}): " + (f"fingerprint {k.fingerprint}" if k.state == "ok" else k.state if k.fingerprint is None else f"{k.state}, fingerprint {k.fingerprint}"))
    log.info("Fernet keys: %s", "; ".join(parts))
    for k in crypto.key_infos():
        if k.state == "invalid":
            log.error("%s is not a valid Fernet key and is ignored", k.name)


async def reencrypt_with_primary() -> int:
    """Re-lock every stored token that only the secondary key could open. Returns how many tokens were moved. Never raises."""
    if not crypto.key_is_valid():
        return 0
    moved = 0
    try:
        targets = [(c, ("access_token", "refresh_token")) for c in await IntegrationConnection.find_all().to_list()]
        targets += [(s, ("refresh_token",)) for s in await EmailSender.find_all().to_list()]
        for doc, fields in targets:
            changes = {}
            for field in fields:
                cipher = getattr(doc, field, "")
                if not cipher:
                    continue
                try:
                    plain, old = crypto.decrypt_checked(cipher)
                except crypto.CryptoError:
                    continue  # locked with a key we do not have: left as it is
                if old:
                    changes[field] = crypto.encrypt(plain)
            if changes:
                await type(doc).find({"_id": doc.id}).update({"$set": changes})
                moved += len(changes)
    except Exception:  # noqa: BLE001
        log.exception("Could not re-encrypt stored tokens with the primary key")
    if moved:
        log.info("Re-encrypted %d stored token(s) with the primary Fernet key", moved)
    return moved
