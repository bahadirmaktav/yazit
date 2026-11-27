from typing import List

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.auth.jwt import get_current_user
from app.database import get_db
from app.models.models import Interface, ProjectMembership, User
from app.schemas.schemas import InterfaceCreate, InterfaceOut, InterfaceUpdate
from app.versioning.service import interface_out, project_custom_types

router = APIRouter(prefix="/projects/{project_id}/interfaces", tags=["interfaces"])


def _assert_member(project_id: int, user: User, db: Session):
    m = db.query(ProjectMembership).filter(
        ProjectMembership.project_id == project_id,
        ProjectMembership.user_id == user.id,
    ).first()
    if not m:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND,
                            detail="Proje bulunamadı")


def _get_interface_or_404(interface_id: int, project_id: int, db: Session) -> Interface:
    iface = db.query(Interface).filter(
        Interface.id == interface_id,
        Interface.project_id == project_id,
    ).first()
    if not iface:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND,
                            detail="Arayüz bulunamadı")
    return iface


@router.get("/", response_model=List[InterfaceOut])
def list_interfaces(
    project_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _assert_member(project_id, current_user, db)
    custom_types = project_custom_types(project_id, db)
    return [interface_out(i, custom_types)
            for i in db.query(Interface).filter(Interface.project_id == project_id).all()]


@router.post("/", response_model=InterfaceOut, status_code=status.HTTP_201_CREATED)
def create_interface(
    project_id: int,
    body: InterfaceCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _assert_member(project_id, current_user, db)
    iface = Interface(
        project_id=project_id,
        name=body.name,
        component_a_id=body.component_a_id,
        component_b_id=body.component_b_id,
    )
    db.add(iface)
    db.commit()
    db.refresh(iface)
    return interface_out(iface, project_custom_types(project_id, db))


@router.get("/{interface_id}", response_model=InterfaceOut)
def get_interface(
    project_id: int,
    interface_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _assert_member(project_id, current_user, db)
    return interface_out(_get_interface_or_404(interface_id, project_id, db),
                         project_custom_types(project_id, db))


@router.patch("/{interface_id}", response_model=InterfaceOut)
def update_interface(
    project_id: int,
    interface_id: int,
    body: InterfaceUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _assert_member(project_id, current_user, db)
    iface = _get_interface_or_404(interface_id, project_id, db)
    if body.name is not None:
        iface.name = body.name
    db.commit()
    db.refresh(iface)
    return interface_out(iface, project_custom_types(project_id, db))


@router.delete("/{interface_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_interface(
    project_id: int,
    interface_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _assert_member(project_id, current_user, db)
    iface = _get_interface_or_404(interface_id, project_id, db)
    db.delete(iface)
    db.commit()
