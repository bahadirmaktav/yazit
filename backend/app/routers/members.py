from typing import List

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.auth.jwt import get_current_user
from app.auth.permissions import require_project_role
from app.database import get_db
from app.models.models import ProjectMembership, ProjectRole, User
from app.schemas.schemas import MemberAdd, MemberOut, MemberUpdate

router = APIRouter(prefix="/projects/{project_id}/members", tags=["members"])


def _out(m: ProjectMembership) -> MemberOut:
    return MemberOut(user_id=m.user_id, username=m.user.username, role=m.role)


def _get_member_or_404(project_id: int, user_id: int, db: Session) -> ProjectMembership:
    m = db.query(ProjectMembership).filter(
        ProjectMembership.project_id == project_id,
        ProjectMembership.user_id == user_id,
    ).first()
    if not m:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Üye bulunamadı")
    return m


def _assert_other_owner(project_id: int, user_id: int, db: Session) -> None:
    """Sahip rolü kaldırılacaksa projede başka bir sahip kalmalı."""
    others = db.query(ProjectMembership).filter(
        ProjectMembership.project_id == project_id,
        ProjectMembership.role == ProjectRole.OWNER,
        ProjectMembership.user_id != user_id,
    ).count()
    if others == 0:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT,
                            detail="Projede en az bir sahip kalmalı")


@router.get("/", response_model=List[MemberOut])
def list_members(
    project_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_project_role(project_id, current_user, db)
    members = (
        db.query(ProjectMembership).join(User)
        .filter(ProjectMembership.project_id == project_id)
        .order_by(User.username)
        .all()
    )
    return [_out(m) for m in members]


@router.post("/", response_model=MemberOut, status_code=status.HTTP_201_CREATED)
def add_member(
    project_id: int,
    body: MemberAdd,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_project_role(project_id, current_user, db, ProjectRole.OWNER)
    user = db.query(User).filter(User.id == body.user_id, User.is_active.is_(True)).first()
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Kullanıcı bulunamadı")
    if db.query(ProjectMembership).filter(
        ProjectMembership.project_id == project_id,
        ProjectMembership.user_id == user.id,
    ).first():
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Kullanıcı zaten üye")
    m = ProjectMembership(project_id=project_id, user_id=user.id, role=body.role)
    db.add(m)
    db.commit()
    db.refresh(m)
    return _out(m)


@router.patch("/{user_id}", response_model=MemberOut)
def update_member(
    project_id: int,
    user_id: int,
    body: MemberUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_project_role(project_id, current_user, db, ProjectRole.OWNER)
    m = _get_member_or_404(project_id, user_id, db)
    if m.role == ProjectRole.OWNER and body.role != ProjectRole.OWNER:
        _assert_other_owner(project_id, user_id, db)
    m.role = body.role
    db.commit()
    db.refresh(m)
    return _out(m)


@router.delete("/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_member(
    project_id: int,
    user_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_project_role(project_id, current_user, db, ProjectRole.OWNER)
    m = _get_member_or_404(project_id, user_id, db)
    if m.role == ProjectRole.OWNER:
        _assert_other_owner(project_id, user_id, db)
    db.delete(m)
    db.commit()
