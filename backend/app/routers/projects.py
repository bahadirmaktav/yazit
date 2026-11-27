from typing import List

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.auth.jwt import get_current_user
from app.auth.permissions import require_project_role
from app.database import get_db
from app.models.models import Project, ProjectMembership, ProjectRole, User
from app.schemas.schemas import ProjectCreate, ProjectOut, ProjectUpdate

router = APIRouter(prefix="/projects", tags=["projects"])


def _out(m: ProjectMembership) -> ProjectOut:
    p = m.project
    return ProjectOut(id=p.id, name=p.name, description=p.description or "", my_role=m.role)


@router.get("/", response_model=List[ProjectOut])
def list_projects(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    memberships = (
        db.query(ProjectMembership)
        .filter(ProjectMembership.user_id == current_user.id)
        .all()
    )
    return [_out(m) for m in memberships]


@router.post("/", response_model=ProjectOut, status_code=status.HTTP_201_CREATED)
def create_project(
    body: ProjectCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    roles = {m.user_id: m.role for m in body.members if m.user_id != current_user.id}
    if roles:
        found = {u.id for u in db.query(User.id).filter(User.id.in_(roles), User.is_active.is_(True))}
        missing = sorted(set(roles) - found)
        if missing:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                                detail=f"Kullanıcı bulunamadı: {', '.join(map(str, missing))}")

    project = Project(name=body.name, description=body.description)
    db.add(project)
    db.flush()
    owner = ProjectMembership(user_id=current_user.id, project_id=project.id, role=ProjectRole.OWNER)
    db.add(owner)
    for user_id, role in roles.items():
        db.add(ProjectMembership(user_id=user_id, project_id=project.id, role=role))
    db.commit()
    db.refresh(owner)
    return _out(owner)


@router.get("/{project_id}", response_model=ProjectOut)
def get_project(
    project_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return _out(require_project_role(project_id, current_user, db))


@router.patch("/{project_id}", response_model=ProjectOut)
def update_project(
    project_id: int,
    body: ProjectUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    membership = require_project_role(project_id, current_user, db, ProjectRole.OWNER)
    project = membership.project
    if body.name is not None:
        project.name = body.name
    if body.description is not None:
        project.description = body.description
    db.commit()
    db.refresh(membership)
    return _out(membership)


@router.delete("/{project_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_project(
    project_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    project = require_project_role(project_id, current_user, db, ProjectRole.OWNER).project
    db.delete(project)
    db.commit()
