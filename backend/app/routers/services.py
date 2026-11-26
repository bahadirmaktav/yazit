from typing import List

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.auth.jwt import get_current_user
from app.database import get_db
from app.models.models import Interface, ProjectMembership, Service, User
from app.schemas.schemas import ServiceCreate, ServiceOut, ServiceUpdate

router = APIRouter(
    prefix="/projects/{project_id}/interfaces/{interface_id}/services",
    tags=["services"],
)


def _assert_interface(project_id: int, interface_id: int, user: User, db: Session) -> Interface:
    m = db.query(ProjectMembership).filter(
        ProjectMembership.project_id == project_id,
        ProjectMembership.user_id == user.id,
    ).first()
    if not m:
        raise HTTPException(status_code=404, detail="Proje bulunamadı")

    iface = db.query(Interface).filter(
        Interface.id == interface_id,
        Interface.project_id == project_id,
    ).first()
    if not iface:
        raise HTTPException(status_code=404, detail="Arayüz bulunamadı")
    return iface


def _get_service_or_404(service_id: int, interface_id: int, db: Session) -> Service:
    svc = db.query(Service).filter(
        Service.id == service_id,
        Service.interface_id == interface_id,
    ).first()
    if not svc:
        raise HTTPException(status_code=404, detail="Servis bulunamadı")
    return svc


@router.get("/", response_model=List[ServiceOut])
def list_services(
    project_id: int,
    interface_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _assert_interface(project_id, interface_id, current_user, db)
    return db.query(Service).filter(Service.interface_id == interface_id).all()


@router.post("/", response_model=ServiceOut, status_code=status.HTTP_201_CREATED)
def create_service(
    project_id: int,
    interface_id: int,
    body: ServiceCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _assert_interface(project_id, interface_id, current_user, db)
    svc = Service(
        interface_id=interface_id,
        name=body.name,
    )
    db.add(svc)
    db.commit()
    db.refresh(svc)
    return svc


@router.get("/{service_id}", response_model=ServiceOut)
def get_service(
    project_id: int,
    interface_id: int,
    service_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _assert_interface(project_id, interface_id, current_user, db)
    return _get_service_or_404(service_id, interface_id, db)


@router.patch("/{service_id}", response_model=ServiceOut)
def update_service(
    project_id: int,
    interface_id: int,
    service_id: int,
    body: ServiceUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _assert_interface(project_id, interface_id, current_user, db)
    svc = _get_service_or_404(service_id, interface_id, db)
    if body.name is not None:
        svc.name = body.name
    db.commit()
    db.refresh(svc)
    return svc


@router.delete("/{service_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_service(
    project_id: int,
    interface_id: int,
    service_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _assert_interface(project_id, interface_id, current_user, db)
    svc = _get_service_or_404(service_id, interface_id, db)
    db.delete(svc)
    db.commit()
