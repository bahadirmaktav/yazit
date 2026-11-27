import hashlib
import os
import secrets
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Optional

import bcrypt
from jose import JWTError, jwt
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import OAuth2PasswordBearer
from sqlalchemy.orm import Session

from app.auth.api_tokens import READ_ONLY_METHODS, is_api_token, lookup_token
from app.database import get_db
from app.models.models import User

_SECRET_FILE = Path(__file__).resolve().parents[2] / ".secret_key"


def _load_secret_key() -> str:
    """YAZIT_SECRET_KEY (eski adı IDL_SECRET_KEY); verilmemişse backend/.secret_key.

    Dosya yoksa rastgele bir anahtarla oluşturulur: herkesçe bilinen sabit bir anahtar kullanılmaz,
    yeniden başlatmada da oturumlar düşmez.
    """
    env = os.getenv("YAZIT_SECRET_KEY") or os.getenv("IDL_SECRET_KEY")
    if env:
        return env
    try:
        key = _SECRET_FILE.read_text(encoding="utf-8").strip()
        if key:
            return key
    except FileNotFoundError:
        pass
    key = secrets.token_urlsafe(48)
    _SECRET_FILE.write_text(key, encoding="utf-8")
    try:
        _SECRET_FILE.chmod(0o600)
    except OSError:
        pass
    return key


SECRET_KEY = _load_secret_key()
ALGORITHM  = "HS256"
ACCESS_TOKEN_EXPIRE_MINUTES = 60 * 8  # 8 saat

oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/auth/login")


# ---------------------------------------------------------------------------
# Yardımcı fonksiyonlar
# ---------------------------------------------------------------------------

def _prepare(password: str) -> bytes:
    # SHA-256 → 64 hex karakter (64 byte) — bcrypt 72 byte sınırının altında
    return hashlib.sha256(password.encode("utf-8")).hexdigest().encode("utf-8")


def hash_password(password: str) -> str:
    return bcrypt.hashpw(_prepare(password), bcrypt.gensalt()).decode("utf-8")


def verify_password(plain: str, hashed: str) -> bool:
    return bcrypt.checkpw(_prepare(plain), hashed.encode("utf-8"))


def create_access_token(data: dict, expires_delta: Optional[timedelta] = None) -> str:
    to_encode = data.copy()
    expire = datetime.now(timezone.utc) + (
        expires_delta or timedelta(minutes=ACCESS_TOKEN_EXPIRE_MINUTES)
    )
    to_encode["exp"] = expire
    return jwt.encode(to_encode, SECRET_KEY, algorithm=ALGORITHM)


def authenticate_user(db: Session, username: str, password: str) -> Optional[User]:
    user = db.query(User).filter(User.username == username).first()
    if not user or not verify_password(password, user.hashed_password):
        return None
    return user


# ---------------------------------------------------------------------------
# Dependency: mevcut kullanıcıyı token'dan çöz
# ---------------------------------------------------------------------------

def get_current_user(
    request: Request,
    token: str = Depends(oauth2_scheme),
    db: Session = Depends(get_db),
) -> User:
    """Bearer değeri `yzt_` ile başlıyorsa kişisel erişim token'ı, değilse oturum JWT'si.

    Hangi yolla girildiği `request.state.api_token`'da durur (JWT ise None).
    """
    credentials_exc = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Geçersiz kimlik bilgileri",
        headers={"WWW-Authenticate": "Bearer"},
    )
    request.state.api_token = None

    if is_api_token(token):
        api_token = lookup_token(db, token)
        if api_token is None or not api_token.user.is_active:
            raise credentials_exc
        if api_token.read_only and request.method not in READ_ONLY_METHODS:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN,
                                detail="Bu token salt-okunur")
        request.state.api_token = api_token
        return api_token.user

    try:
        payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
        username: str = payload.get("sub")
        if username is None:
            raise credentials_exc
    except JWTError:
        raise credentials_exc

    user = db.query(User).filter(User.username == username).first()
    if user is None or not user.is_active:
        raise credentials_exc
    return user


def get_session_user(
    request: Request,
    user: User = Depends(get_current_user),
) -> User:
    """Yalnızca oturum JWT'siyle izin verilen işlemler (token yönetimi): sızan bir erişim
    token'ı yeni token üretemesin, kendini ya da diğerlerini silemesin."""
    if request.state.api_token is not None:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN,
                            detail="Bu işlem erişim token'ıyla yapılamaz; oturum açarak yap")
    return user
