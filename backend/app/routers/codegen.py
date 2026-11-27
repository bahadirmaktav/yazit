from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response
from sqlalchemy.orm import Session

from app.auth.jwt import get_current_user
from app.codegen.generator import generate_preview, generate_zip
from app.database import get_db
from app.models.models import Component, CustomType, Interface, ProjectMembership, User

router = APIRouter(prefix="/projects/{project_id}/components", tags=["codegen"])


@router.get("/{component_id}/generate")
def generate_code(
    project_id: int,
    component_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if not db.query(ProjectMembership).filter(
        ProjectMembership.project_id == project_id,
        ProjectMembership.user_id == current_user.id,
    ).first():
        raise HTTPException(status_code=404, detail="Proje bulunamadı")

    component = db.query(Component).filter(
        Component.id == component_id,
        Component.project_id == project_id,
    ).first()
    if not component:
        raise HTTPException(status_code=404, detail="Bileşen bulunamadı")

    # Bu bileşenin yer aldığı arayüzleri getir
    interfaces = db.query(Interface).filter(
        Interface.project_id == project_id,
        (Interface.component_a_id == component_id) |
        (Interface.component_b_id == component_id),
    ).all()

    custom_types = db.query(CustomType).filter(
        CustomType.project_id == project_id
    ).all()

    zip_bytes = generate_zip(
        component=component,
        project=component.project,
        interfaces=interfaces,
        custom_types=custom_types,
    )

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
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if not db.query(ProjectMembership).filter(
        ProjectMembership.project_id == project_id,
        ProjectMembership.user_id == current_user.id,
    ).first():
        raise HTTPException(status_code=404, detail="Proje bulunamadı")

    component = db.query(Component).filter(
        Component.id == component_id,
        Component.project_id == project_id,
    ).first()
    if not component:
        raise HTTPException(status_code=404, detail="Bileşen bulunamadı")

    interfaces = db.query(Interface).filter(
        Interface.project_id == project_id,
        (Interface.component_a_id == component_id) |
        (Interface.component_b_id == component_id),
    ).all()

    custom_types = db.query(CustomType).filter(
        CustomType.project_id == project_id
    ).all()

    files = generate_preview(
        component=component,
        project=component.project,
        interfaces=interfaces,
        custom_types=custom_types,
    )

    return {"files": files}
