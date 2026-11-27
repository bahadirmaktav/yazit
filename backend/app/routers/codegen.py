from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response
from sqlalchemy.orm import Session

from app.auth.jwt import get_current_user
from app.codegen.generator import TypeConflictError, generate_preview, generate_zip
from app.database import get_db
from app.models.models import Component, ProjectMembership, User
from app.versioning.service import codegen_sources

router = APIRouter(prefix="/projects/{project_id}/components", tags=["codegen"])


def _prepare(project_id: int, component_id: int, release_id: Optional[int],
             user: User, db: Session) -> tuple[Component, Dict[str, Any]]:
    """Erişimi doğrular, bileşeni ve üretim girdilerini döner.

    release_id verilirse kod o sürümdeki arayüz versiyonlarının snapshot'larından üretilir.
    """
    if not db.query(ProjectMembership).filter(
        ProjectMembership.project_id == project_id,
        ProjectMembership.user_id == user.id,
    ).first():
        raise HTTPException(status_code=404, detail="Proje bulunamadı")

    component = db.query(Component).filter(
        Component.id == component_id,
        Component.project_id == project_id,
    ).first()
    if not component:
        raise HTTPException(status_code=404, detail="Bileşen bulunamadı")

    try:
        info = codegen_sources(project_id, component, release_id, db)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return component, info


def _conflict(exc: TypeConflictError) -> HTTPException:
    names = ", ".join(c["type"] for c in exc.conflicts)
    return HTTPException(status_code=409, detail={
        "message": f"Bileşenin arayüzleri şu tipleri farklı tanımlarla kullanıyor: {names}. "
                   "Sürümde bu arayüzlerin aynı tip tanımını içeren versiyonlarını seç.",
        "conflicts": exc.conflicts,
    })


@router.get("/{component_id}/generate")
def generate_code(
    project_id: int,
    component_id: int,
    release_id: Optional[int] = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    component, info = _prepare(project_id, component_id, release_id, current_user, db)
    try:
        zip_bytes = generate_zip(component.id, component.name, info["sources"], info["manifest"])
    except TypeConflictError as exc:
        raise _conflict(exc) from exc

    return Response(
        content=zip_bytes,
        media_type="application/zip",
        headers={
            "Content-Disposition": f'attachment; filename="{component.name}_generated.zip"'
        },
    )


@router.get("/{component_id}/preview")
def preview_code(
    project_id: int,
    component_id: int,
    release_id: Optional[int] = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    component, info = _prepare(project_id, component_id, release_id, current_user, db)
    try:
        files = generate_preview(component.id, component.name, info["sources"], info["manifest"])
    except TypeConflictError as exc:
        raise _conflict(exc) from exc

    return {
        "files": files,
        "source": info["source"],
        "interfaces": info["interfaces"],
        "skipped": info["skipped"],
    }
