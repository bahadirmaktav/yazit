from typing import List

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.auth.jwt import get_current_user
from app.auth.permissions import require_project_role
from app.database import get_db
from app.models.models import CustomType, ProjectRole, TypeField, User
from app.schemas.schemas import (
    CustomTypeCreate, CustomTypeOut, CustomTypeUpdate,
    TypeFieldCreate, TypeFieldOut, TypeFieldUpdate,
)

router = APIRouter(prefix="/projects/{project_id}/types", tags=["types"])


def _assert_member(project_id: int, user: User, db: Session, min_role: ProjectRole = ProjectRole.VIEWER):
    require_project_role(project_id, user, db, min_role)


def _get_type_or_404(type_id: int, project_id: int, db: Session) -> CustomType:
    ct = db.query(CustomType).filter(
        CustomType.id == type_id, CustomType.project_id == project_id
    ).first()
    if not ct:
        raise HTTPException(status_code=404, detail="Tip bulunamadı")
    return ct


# ---------------------------------------------------------------------------
# Custom types
# ---------------------------------------------------------------------------

@router.get("/", response_model=List[CustomTypeOut])
def list_types(
    project_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _assert_member(project_id, current_user, db)
    return db.query(CustomType).filter(CustomType.project_id == project_id).all()


@router.post("/", response_model=CustomTypeOut, status_code=status.HTTP_201_CREATED)
def create_type(
    project_id: int,
    body: CustomTypeCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _assert_member(project_id, current_user, db, ProjectRole.EDITOR)
    ct = CustomType(project_id=project_id, name=body.name, kind=body.kind, base_type=body.base_type)
    db.add(ct)
    db.commit()
    db.refresh(ct)
    return ct


@router.get("/{type_id}", response_model=CustomTypeOut)
def get_type(
    project_id: int,
    type_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _assert_member(project_id, current_user, db)
    return _get_type_or_404(type_id, project_id, db)


@router.patch("/{type_id}", response_model=CustomTypeOut)
def update_type(
    project_id: int,
    type_id: int,
    body: CustomTypeUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _assert_member(project_id, current_user, db, ProjectRole.EDITOR)
    ct = _get_type_or_404(type_id, project_id, db)
    if body.name is not None:
        ct.name = body.name
    db.commit()
    db.refresh(ct)
    return ct


@router.delete("/{type_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_type(
    project_id: int,
    type_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _assert_member(project_id, current_user, db, ProjectRole.EDITOR)
    ct = _get_type_or_404(type_id, project_id, db)
    db.delete(ct)
    db.commit()


# ---------------------------------------------------------------------------
# TypeFields
# ---------------------------------------------------------------------------

@router.get("/{type_id}/fields", response_model=List[TypeFieldOut])
def list_fields(
    project_id: int,
    type_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _assert_member(project_id, current_user, db)
    _get_type_or_404(type_id, project_id, db)
    return db.query(TypeField).filter(TypeField.custom_type_id == type_id).order_by(TypeField.order).all()


@router.post("/{type_id}/fields", response_model=TypeFieldOut, status_code=status.HTTP_201_CREATED)
def create_field(
    project_id: int,
    type_id: int,
    body: TypeFieldCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _assert_member(project_id, current_user, db, ProjectRole.EDITOR)
    _get_type_or_404(type_id, project_id, db)
    field = TypeField(
        custom_type_id=type_id,
        name=body.name,
        type_name=body.type_name,
        int_value=body.int_value,
        default_value=body.default_value if body.collection_kind is None else None,
        order=body.order,
        collection_kind=body.collection_kind,
        array_size=body.array_size if body.collection_kind == "array" else None,
        bit_width=body.bit_width,
    )
    db.add(field)
    db.commit()
    db.refresh(field)
    return field


@router.patch("/{type_id}/fields/{field_id}", response_model=TypeFieldOut)
def update_field(
    project_id: int,
    type_id: int,
    field_id: int,
    body: TypeFieldUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _assert_member(project_id, current_user, db, ProjectRole.EDITOR)
    _get_type_or_404(type_id, project_id, db)
    field = db.query(TypeField).filter(
        TypeField.id == field_id, TypeField.custom_type_id == type_id
    ).first()
    if not field:
        raise HTTPException(status_code=404, detail="Alan bulunamadı")
    if body.name is not None:
        field.name = body.name
    if body.type_name is not None:
        field.type_name = body.type_name
    if body.int_value is not None:
        field.int_value = body.int_value
    if body.order is not None:
        field.order = body.order
    if body.collection_kind is not None or "collection_kind" in body.model_fields_set:
        field.collection_kind = body.collection_kind
        field.array_size = body.array_size if body.collection_kind == "array" else None
        if body.collection_kind is not None:
            field.default_value = None
    if "default_value" in body.model_fields_set and field.collection_kind is None:
        field.default_value = body.default_value
    if body.bit_width is not None:
        field.bit_width = body.bit_width
    db.commit()
    db.refresh(field)
    return field


@router.delete("/{type_id}/fields/{field_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_field(
    project_id: int,
    type_id: int,
    field_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _assert_member(project_id, current_user, db, ProjectRole.EDITOR)
    _get_type_or_404(type_id, project_id, db)
    field = db.query(TypeField).filter(
        TypeField.id == field_id, TypeField.custom_type_id == type_id
    ).first()
    if not field:
        raise HTTPException(status_code=404, detail="Alan bulunamadı")
    db.delete(field)
    db.commit()
