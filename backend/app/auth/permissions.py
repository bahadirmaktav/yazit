"""Proje bazlı yetki kontrolü.

VIEWER < EDITOR < OWNER. Üye olmayan kullanıcı projeyi hiç görmez (404); üye ama rolü
yetersizse 403 döner.
"""
from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from app.models.models import ProjectMembership, ProjectRole, User

ROLE_RANK = {ProjectRole.VIEWER: 0, ProjectRole.EDITOR: 1, ProjectRole.OWNER: 2}


def get_membership(project_id: int, user: User, db: Session) -> ProjectMembership | None:
    return db.query(ProjectMembership).filter(
        ProjectMembership.project_id == project_id,
        ProjectMembership.user_id == user.id,
    ).first()


def require_project_role(
    project_id: int,
    user: User,
    db: Session,
    min_role: ProjectRole = ProjectRole.VIEWER,
) -> ProjectMembership:
    membership = get_membership(project_id, user, db)
    if not membership:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Proje bulunamadı")
    if ROLE_RANK[membership.role] < ROLE_RANK[min_role]:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN,
                            detail="Bu işlem için yetkin yok")
    return membership
