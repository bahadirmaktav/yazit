import logging
import os

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.auth.jwt import authenticate_user, create_access_token, get_current_user, hash_password
from app.database import get_db
from app.models.models import User
from app.samples.autonomous_robot import create_sample_project
from app.schemas.schemas import AuthConfig, LoginRequest, RegisterRequest, TokenResponse, UserOut

router = APIRouter(prefix="/auth", tags=["auth"])
log = logging.getLogger(__name__)


def registration_enabled() -> bool:
    """Herkese açık kayıt; YAZIT_ALLOW_REGISTRATION=0 ile kapatılır (yalnızca create_user betiği kalır)."""
    return os.getenv("YAZIT_ALLOW_REGISTRATION", "1").strip().lower() not in {"0", "false", "no", "off"}


@router.get("/config", response_model=AuthConfig)
def auth_config():
    return AuthConfig(registration_enabled=registration_enabled())


@router.post("/login", response_model=TokenResponse)
def login(body: LoginRequest, db: Session = Depends(get_db)):
    user = authenticate_user(db, body.username, body.password)
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Kullanıcı adı veya parola hatalı",
        )
    token = create_access_token({"sub": user.username})
    return TokenResponse(access_token=token)


@router.post("/register", response_model=TokenResponse, status_code=status.HTTP_201_CREATED)
def register(body: RegisterRequest, db: Session = Depends(get_db)):
    if not registration_enabled():
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Kayıt kapalı")
    # Büyük/küçük harf farkıyla birbirine benzeyen hesaplar açılmasın
    taken = db.query(User.id).filter(func.lower(User.username) == body.username.lower()).first()
    if taken:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Bu kullanıcı adı alınmış")

    user = User(username=body.username, hashed_password=hash_password(body.password))
    db.add(user)
    db.flush()
    # Boş bir hesapla başlamasın: örnek proje. Kurulamazsa kayıt yine tamamlanır.
    try:
        with db.begin_nested():
            create_sample_project(db, user)
    except Exception:  # noqa: BLE001
        log.exception("Örnek proje kurulamadı (kullanıcı %s)", user.username)
    db.commit()
    return TokenResponse(access_token=create_access_token({"sub": user.username}))


@router.get("/me", response_model=UserOut)
def me(current_user=Depends(get_current_user)):
    return current_user
