"""Kişisel erişim token'ları (MCP sunucusu, betikler).

Biçim `yzt_<rastgele>`. Değer yüksek entropili olduğundan sha256 ile saklamak yeterli (bcrypt'e
gerek yok); düz değer yalnızca oluşturma cevabında bir kez döner.
"""
import hashlib
import secrets
from datetime import datetime, timedelta, timezone

from sqlalchemy.orm import Session

from app.models.models import ApiToken

TOKEN_PREFIX = "yzt_"
_DISPLAY_LEN = len(TOKEN_PREFIX) + 6
_LAST_USED_RESOLUTION = timedelta(minutes=1)

# Salt-okunur token'ların yapabildiği istekler
READ_ONLY_METHODS = {"GET", "HEAD", "OPTIONS"}


def is_api_token(raw: str) -> bool:
    return raw.startswith(TOKEN_PREFIX)


def hash_token(raw: str) -> str:
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def generate_token() -> tuple[str, str, str]:
    """(düz değer, görünen önek, hash)"""
    raw = TOKEN_PREFIX + secrets.token_urlsafe(32)
    return raw, raw[:_DISPLAY_LEN], hash_token(raw)


def _as_utc(v: datetime) -> datetime:
    return v if v.tzinfo else v.replace(tzinfo=timezone.utc)


def lookup_token(db: Session, raw: str) -> ApiToken | None:
    token = db.query(ApiToken).filter(ApiToken.token_hash == hash_token(raw)).first()
    if token is None:
        return None
    now = datetime.now(timezone.utc)
    # Her istekte yazmamak için dakikalık çözünürlük
    if token.last_used_at is None or now - _as_utc(token.last_used_at) >= _LAST_USED_RESOLUTION:
        token.last_used_at = now
        db.commit()
    return token
