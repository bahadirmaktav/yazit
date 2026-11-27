from typing import List

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.auth.jwt import get_current_user
from app.auth.permissions import require_project_role
from app.database import get_db
from app.models.models import Interface, Message, ProjectRole, Service, User
from app.schemas.schemas import MessageCreate, MessageOut, MessageReorder, MessageUpdate

router = APIRouter(
    prefix="/projects/{project_id}/interfaces/{interface_id}/services/{service_id}/messages",
    tags=["messages"],
)


def _assert_service(
    project_id: int, interface_id: int, service_id: int, user: User, db: Session,
    min_role: ProjectRole = ProjectRole.VIEWER,
) -> Service:
    require_project_role(project_id, user, db, min_role)

    iface = db.query(Interface).filter(
        Interface.id == interface_id, Interface.project_id == project_id
    ).first()
    if not iface:
        raise HTTPException(status_code=404, detail="Arayüz bulunamadı")

    svc = db.query(Service).filter(
        Service.id == service_id, Service.interface_id == interface_id
    ).first()
    if not svc:
        raise HTTPException(status_code=404, detail="Servis bulunamadı")
    return svc


def _get_message_or_404(message_id: int, service_id: int, db: Session) -> Message:
    msg = db.query(Message).filter(
        Message.id == message_id, Message.service_id == service_id
    ).first()
    if not msg:
        raise HTTPException(status_code=404, detail="Mesaj bulunamadı")
    return msg


@router.get("/", response_model=List[MessageOut])
def list_messages(
    project_id: int,
    interface_id: int,
    service_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _assert_service(project_id, interface_id, service_id, current_user, db)
    return (
        db.query(Message)
        .filter(Message.service_id == service_id)
        .order_by(Message.order, Message.id)
        .all()
    )


@router.post("/", response_model=MessageOut, status_code=status.HTTP_201_CREATED)
def create_message(
    project_id: int,
    interface_id: int,
    service_id: int,
    body: MessageCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _assert_service(project_id, interface_id, service_id, current_user, db, ProjectRole.EDITOR)
    max_order = db.query(func.max(Message.order)).filter(Message.service_id == service_id).scalar()
    msg = Message(
        service_id=service_id, name=body.name, direction=body.direction,
        order=(max_order + 1) if max_order is not None else 0,
    )
    db.add(msg)
    db.commit()
    db.refresh(msg)
    return msg


@router.put("/order", response_model=List[MessageOut])
def reorder_messages(
    project_id: int,
    interface_id: int,
    service_id: int,
    body: MessageReorder,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Servisteki mesajların sırasını verilen id listesine göre yeniden yazar."""
    _assert_service(project_id, interface_id, service_id, current_user, db, ProjectRole.EDITOR)
    msgs = {m.id: m for m in db.query(Message).filter(Message.service_id == service_id).all()}
    if sorted(body.ids) != sorted(msgs):
        raise HTTPException(status_code=400, detail="Mesaj listesi servisle uyuşmuyor")
    for i, mid in enumerate(body.ids):
        msgs[mid].order = i
    db.commit()
    return [msgs[mid] for mid in body.ids]


@router.get("/{message_id}", response_model=MessageOut)
def get_message(
    project_id: int,
    interface_id: int,
    service_id: int,
    message_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _assert_service(project_id, interface_id, service_id, current_user, db)
    return _get_message_or_404(message_id, service_id, db)


@router.patch("/{message_id}", response_model=MessageOut)
def update_message(
    project_id: int,
    interface_id: int,
    service_id: int,
    message_id: int,
    body: MessageUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _assert_service(project_id, interface_id, service_id, current_user, db, ProjectRole.EDITOR)
    msg = _get_message_or_404(message_id, service_id, db)
    if body.name is not None:
        msg.name = body.name
    if body.direction is not None:
        msg.direction = body.direction
    db.commit()
    db.refresh(msg)
    return msg


@router.delete("/{message_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_message(
    project_id: int,
    interface_id: int,
    service_id: int,
    message_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _assert_service(project_id, interface_id, service_id, current_user, db, ProjectRole.EDITOR)
    msg = _get_message_or_404(message_id, service_id, db)
    db.delete(msg)
    db.commit()
