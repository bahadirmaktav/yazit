import json
from typing import List

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.auth.jwt import get_current_user
from app.database import get_db
from app.models.models import Interface, InterfaceVersion, ProjectMembership, User
from app.schemas.schemas import (
    InterfaceDraftOut, InterfaceVersionCreate, InterfaceVersionDetail, InterfaceVersionOut,
)
from app.versioning.contract import canonical_json
from app.versioning.service import draft_info

router = APIRouter(
    prefix="/projects/{project_id}/interfaces/{interface_id}/versions",
    tags=["versions"],
)


def _get_interface(project_id: int, interface_id: int, user: User, db: Session) -> Interface:
    if not db.query(ProjectMembership).filter(
        ProjectMembership.project_id == project_id,
        ProjectMembership.user_id == user.id,
    ).first():
        raise HTTPException(status_code=404, detail="Proje bulunamadı")
    iface = db.query(Interface).filter(
        Interface.id == interface_id, Interface.project_id == project_id
    ).first()
    if not iface:
        raise HTTPException(status_code=404, detail="Arayüz bulunamadı")
    return iface


@router.get("/", response_model=List[InterfaceVersionOut])
def list_versions(
    project_id: int,
    interface_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    iface = _get_interface(project_id, interface_id, current_user, db)
    return sorted(iface.versions, key=lambda v: v.number, reverse=True)


# /draft, /{version_id}'den önce tanımlanmalı
@router.get("/draft", response_model=InterfaceDraftOut)
def get_draft(
    project_id: int,
    interface_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    iface = _get_interface(project_id, interface_id, current_user, db)
    return draft_info(iface, db)


@router.get("/{version_id}", response_model=InterfaceVersionDetail)
def get_version(
    project_id: int,
    interface_id: int,
    version_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _get_interface(project_id, interface_id, current_user, db)
    v = db.query(InterfaceVersion).filter(
        InterfaceVersion.id == version_id, InterfaceVersion.interface_id == interface_id
    ).first()
    if not v:
        raise HTTPException(status_code=404, detail="Versiyon bulunamadı")
    return {**InterfaceVersionOut.model_validate(v).model_dump(), "contract": json.loads(v.contract)}


@router.post("/", response_model=InterfaceVersionOut, status_code=status.HTTP_201_CREATED)
def create_version(
    project_id: int,
    interface_id: int,
    body: InterfaceVersionCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    iface = _get_interface(project_id, interface_id, current_user, db)
    draft = draft_info(iface, db)

    if not draft["has_changes"]:
        raise HTTPException(status_code=409, detail="Son versiyondan bu yana değişiklik yok")
    errors = [i for i in draft["issues"] if i["level"] == "error"]
    if errors:
        raise HTTPException(status_code=422, detail={"message": "Arayüzde hatalar var", "issues": errors})

    number = body.number if body.number is not None else draft["suggested_number"]
    latest = draft["latest_version"]
    if number < 1 or (latest is not None and number <= latest):
        raise HTTPException(
            status_code=422,
            detail=f"Versiyon numarası {latest if latest is not None else 0}'dan büyük olmalı",
        )

    v = InterfaceVersion(
        interface_id=iface.id,
        number=number,
        contract=canonical_json(draft["contract"]),
        contract_hash=draft["contract_hash"],
        note=body.note.strip(),
        created_by_id=current_user.id,
    )
    db.add(v)
    db.commit()
    db.refresh(v)
    return v
