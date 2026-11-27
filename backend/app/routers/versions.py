import json
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.auth.jwt import get_current_user
from app.auth.permissions import require_project_role
from app.database import get_db
from app.models.models import Interface, InterfaceVersion, ProjectRole, User
from app.schemas.schemas import (
    DiscardPreviewOut, InterfaceDraftOut, InterfaceVersionCreate, InterfaceVersionDetail,
    InterfaceVersionOut, VersionCompareOut,
)
from app.versioning.contract import build_contract, canonical_json, diff_contracts
from app.versioning.service import (
    RestoreError, discard_preview, draft_info, latest_version, project_custom_types, restore_interface,
)

router = APIRouter(
    prefix="/projects/{project_id}/interfaces/{interface_id}/versions",
    tags=["versions"],
)


def _get_interface(
    project_id: int, interface_id: int, user: User, db: Session,
    min_role: ProjectRole = ProjectRole.VIEWER,
) -> Interface:
    require_project_role(project_id, user, db, min_role)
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


@router.get("/live")
def get_live_contract(
    project_id: int,
    interface_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Güncel (kaydedilmemiş olabilir) sözleşme — snapshot'larla aynı biçim. MCP / betikler için."""
    iface = _get_interface(project_id, interface_id, current_user, db)
    return build_contract(iface, project_custom_types(project_id, db))


@router.get("/discard", response_model=DiscardPreviewOut)
def get_discard_preview(
    project_id: int,
    interface_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Kaydedilmemiş değişiklikleri geri almanın etkisi: geri alınacaklar, etkilenen arayüzler."""
    iface = _get_interface(project_id, interface_id, current_user, db)
    try:
        return discard_preview(iface, db)
    except LookupError as e:
        raise HTTPException(status_code=409, detail=str(e))


@router.post("/discard", response_model=DiscardPreviewOut)
def discard_changes(
    project_id: int,
    interface_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Güncel hali son versiyonun snapshot'ına döndürür. Dönen değer: geri alınanlar."""
    iface = _get_interface(project_id, interface_id, current_user, db, ProjectRole.EDITOR)
    try:
        preview = discard_preview(iface, db)
    except LookupError as e:
        raise HTTPException(status_code=409, detail=str(e))
    if not preview["has_changes"]:
        raise HTTPException(status_code=409, detail="Geri alınacak değişiklik yok")
    try:
        restore_interface(iface, latest_version(iface), db)
    except RestoreError as e:
        db.rollback()
        raise HTTPException(status_code=409, detail=str(e))
    db.commit()
    return preview


@router.get("/compare", response_model=VersionCompareOut)
def compare_versions(
    project_id: int,
    interface_id: int,
    from_id: Optional[int] = None,
    to_id: Optional[int] = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """from_id → to_id değişiklikleri. from_id yoksa boş sözleşmeden, to_id yoksa güncel halden."""
    iface = _get_interface(project_id, interface_id, current_user, db)

    def load(version_id: int) -> InterfaceVersion:
        v = db.query(InterfaceVersion).filter(
            InterfaceVersion.id == version_id, InterfaceVersion.interface_id == interface_id
        ).first()
        if not v:
            raise HTTPException(status_code=404, detail="Versiyon bulunamadı")
        return v

    old_v = load(from_id) if from_id is not None else None
    new_v = load(to_id) if to_id is not None else None
    old = json.loads(old_v.contract) if old_v else None
    new = json.loads(new_v.contract) if new_v else build_contract(iface, project_custom_types(project_id, db))
    return {
        "from_number": old_v.number if old_v else None,
        "to_number": new_v.number if new_v else None,
        "changes": diff_contracts(old, new),
    }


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
    iface = _get_interface(project_id, interface_id, current_user, db, ProjectRole.EDITOR)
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
