"""Kullanıcının kendi kişisel erişim token'ları. Yalnızca oturum JWT'siyle yönetilir."""
from typing import List

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.auth.api_tokens import generate_token
from app.auth.jwt import get_session_user
from app.database import get_db
from app.models.models import ApiToken, User
from app.schemas.schemas import ApiTokenCreate, ApiTokenCreated, ApiTokenOut

router = APIRouter(prefix="/auth/tokens", tags=["auth"])


@router.get("/", response_model=List[ApiTokenOut])
def list_tokens(db: Session = Depends(get_db), user: User = Depends(get_session_user)):
    return (db.query(ApiToken).filter(ApiToken.user_id == user.id)
            .order_by(ApiToken.created_at.desc(), ApiToken.id.desc()).all())


@router.post("/", response_model=ApiTokenCreated, status_code=status.HTTP_201_CREATED)
def create_token(body: ApiTokenCreate, db: Session = Depends(get_db),
                 user: User = Depends(get_session_user)):
    raw, prefix, token_hash = generate_token()
    token = ApiToken(user_id=user.id, name=body.name, prefix=prefix,
                     token_hash=token_hash, read_only=body.read_only)
    db.add(token)
    db.commit()
    db.refresh(token)
    return ApiTokenCreated(
        id=token.id, name=token.name, prefix=token.prefix, read_only=token.read_only,
        created_at=token.created_at, last_used_at=token.last_used_at, token=raw,
    )


@router.delete("/{token_id}", status_code=status.HTTP_204_NO_CONTENT)
def revoke_token(token_id: int, db: Session = Depends(get_db),
                 user: User = Depends(get_session_user)):
    token = db.query(ApiToken).filter(ApiToken.id == token_id, ApiToken.user_id == user.id).first()
    if token is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Token bulunamadı")
    db.delete(token)
    db.commit()
