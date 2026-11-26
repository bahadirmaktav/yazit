from typing import List

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.auth.jwt import get_current_user
from app.database import get_db
from app.models.models import Component, ProjectMembership, User
from app.schemas.schemas import ComponentCreate, ComponentOut, ComponentUpdate

router = APIRouter(prefix="/projects/{project_id}/components", tags=["components"])


def _assert_member(project_id: int, user: User, db: Session):
    m = db.query(ProjectMembership).filter(
        ProjectMembership.project_id == project_id,
        ProjectMembership.user_id == user.id,
    ).first()
    if not m:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND,
                            detail="Proje bulunamadı")


def _get_component_or_404(component_id: int, project_id: int, db: Session) -> Component:
    c = db.query(Component).filter(
        Component.id == component_id,
        Component.project_id == project_id,
    ).first()
    if not c:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND,
                            detail="Bileşen bulunamadı")
    return c


@router.get("/", response_model=List[ComponentOut])
def list_components(
    project_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _assert_member(project_id, current_user, db)
    return db.query(Component).filter(Component.project_id == project_id).all()


@router.post("/", response_model=ComponentOut, status_code=status.HTTP_201_CREATED)
def create_component(
    project_id: int,
    body: ComponentCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _assert_member(project_id, current_user, db)
    component = Component(project_id=project_id, name=body.name)
    db.add(component)
    db.commit()
    db.refresh(component)
    return component


@router.get("/{component_id}", response_model=ComponentOut)
def get_component(
    project_id: int,
    component_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _assert_member(project_id, current_user, db)
    return _get_component_or_404(component_id, project_id, db)


@router.patch("/{component_id}", response_model=ComponentOut)
def update_component(
    project_id: int,
    component_id: int,
    body: ComponentUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _assert_member(project_id, current_user, db)
    component = _get_component_or_404(component_id, project_id, db)
    if body.name is not None:
        component.name = body.name
    db.commit()
    db.refresh(component)
    return component


@router.delete("/{component_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_component(
    project_id: int,
    component_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _assert_member(project_id, current_user, db)
    component = _get_component_or_404(component_id, project_id, db)
    db.delete(component)
    db.commit()
