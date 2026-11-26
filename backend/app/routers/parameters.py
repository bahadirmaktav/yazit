from typing import List

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.auth.jwt import get_current_user
from app.database import get_db
from app.models.models import (
    Interface, Message, Parameter, ProjectMembership, Service, User
)
from app.schemas.schemas import ParameterCreate, ParameterOut, ParameterUpdate

router = APIRouter(
    prefix=(
        "/projects/{project_id}/interfaces/{interface_id}"
        "/services/{service_id}/messages/{message_id}/parameters"
    ),
    tags=["parameters"],
)


def _assert_message(
    project_id: int, interface_id: int, service_id: int, message_id: int,
    user: User, db: Session,
) -> Message:
    if not db.query(ProjectMembership).filter(
        ProjectMembership.project_id == project_id,
        ProjectMembership.user_id == user.id,
    ).first():
        raise HTTPException(status_code=404, detail="Proje bulunamadı")

    if not db.query(Interface).filter(
        Interface.id == interface_id, Interface.project_id == project_id
    ).first():
        raise HTTPException(status_code=404, detail="Arayüz bulunamadı")

    if not db.query(Service).filter(
        Service.id == service_id, Service.interface_id == interface_id
    ).first():
        raise HTTPException(status_code=404, detail="Servis bulunamadı")

    msg = db.query(Message).filter(
        Message.id == message_id, Message.service_id == service_id
    ).first()
    if not msg:
        raise HTTPException(status_code=404, detail="Mesaj bulunamadı")
    return msg


def _get_param_or_404(param_id: int, message_id: int, db: Session) -> Parameter:
    p = db.query(Parameter).filter(
        Parameter.id == param_id, Parameter.message_id == message_id
    ).first()
    if not p:
        raise HTTPException(status_code=404, detail="Parametre bulunamadı")
    return p


@router.get("/", response_model=List[ParameterOut])
def list_parameters(
    project_id: int, interface_id: int, service_id: int, message_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _assert_message(project_id, interface_id, service_id, message_id, current_user, db)
    return db.query(Parameter).filter(Parameter.message_id == message_id).order_by(Parameter.order).all()


@router.post("/", response_model=ParameterOut, status_code=status.HTTP_201_CREATED)
def create_parameter(
    project_id: int, interface_id: int, service_id: int, message_id: int,
    body: ParameterCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _assert_message(project_id, interface_id, service_id, message_id, current_user, db)
    param = Parameter(
        message_id=message_id,
        name=body.name,
        type_name=body.type_name,
        order=body.order,
        collection_kind=body.collection_kind,
        array_size=body.array_size if body.collection_kind == "array" else None,
    )
    db.add(param)
    db.commit()
    db.refresh(param)
    return param


@router.patch("/{param_id}", response_model=ParameterOut)
def update_parameter(
    project_id: int, interface_id: int, service_id: int, message_id: int,
    param_id: int,
    body: ParameterUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _assert_message(project_id, interface_id, service_id, message_id, current_user, db)
    param = _get_param_or_404(param_id, message_id, db)
    if body.name is not None:
        param.name = body.name
    if body.type_name is not None:
        param.type_name = body.type_name
    if body.order is not None:
        param.order = body.order
    if body.collection_kind is not None or "collection_kind" in body.model_fields_set:
        param.collection_kind = body.collection_kind
        param.array_size = body.array_size if body.collection_kind == "array" else None
    db.commit()
    db.refresh(param)
    return param


@router.delete("/{param_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_parameter(
    project_id: int, interface_id: int, service_id: int, message_id: int,
    param_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _assert_message(project_id, interface_id, service_id, message_id, current_user, db)
    param = _get_param_or_404(param_id, message_id, db)
    db.delete(param)
    db.commit()
