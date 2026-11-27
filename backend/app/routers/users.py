from typing import List

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.auth.jwt import get_current_user
from app.database import get_db
from app.models.models import User
from app.schemas.schemas import UserSummary

router = APIRouter(prefix="/users", tags=["users"])


@router.get("/", response_model=List[UserSummary])
def search_users(
    q: str = "",
    limit: int = Query(20, ge=1, le=50),
    db: Session = Depends(get_db),
    _current_user: User = Depends(get_current_user),
):
    """Üye eklerken kullanıcı adı önerisi: aktif kullanıcılar, ada göre sıralı."""
    query = db.query(User).filter(User.is_active.is_(True))
    if q.strip():
        query = query.filter(User.username.ilike(f"%{q.strip()}%"))
    return query.order_by(User.username).limit(limit).all()
