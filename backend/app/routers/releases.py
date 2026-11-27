from typing import List

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.auth.jwt import get_current_user
from app.auth.permissions import require_project_role
from app.database import get_db
from app.models.models import (
    _utcnow, Interface, InterfaceVersion, ProjectRelease, ProjectReleaseEntry, ProjectRole, User,
)
from app.schemas.schemas import (
    ProjectReleaseCreate, ProjectReleaseOut, ProjectReleaseUpdate, ReleaseEntriesUpdate,
)
from app.versioning.service import latest_version

router = APIRouter(prefix="/projects/{project_id}/releases", tags=["releases"])


def _assert_member(
    project_id: int, user: User, db: Session,
    min_role: ProjectRole = ProjectRole.VIEWER,
) -> None:
    require_project_role(project_id, user, db, min_role)


def _get_release(project_id: int, release_id: int, db: Session) -> ProjectRelease:
    r = db.query(ProjectRelease).filter(
        ProjectRelease.id == release_id, ProjectRelease.project_id == project_id
    ).first()
    if not r:
        raise HTTPException(status_code=404, detail="Sürüm bulunamadı")
    return r


def _out(r: ProjectRelease) -> dict:
    return {
        "id": r.id,
        "project_id": r.project_id,
        "name": r.name,
        "note": r.note,
        "created_at": r.created_at,
        "updated_at": r.updated_at,
        "entries": sorted(
            (
                {
                    "interface_id": e.interface_id,
                    "interface_version_id": e.interface_version_id,
                    "number": e.interface_version.number,
                }
                for e in r.entries
            ),
            key=lambda e: e["interface_id"],
        ),
    }


def _assert_unique_name(project_id: int, name: str, db: Session, exclude_id: int = 0) -> str:
    name = name.strip()
    if not name:
        raise HTTPException(status_code=422, detail="Sürüm adı boş olamaz")
    if db.query(ProjectRelease).filter(
        ProjectRelease.project_id == project_id,
        ProjectRelease.name == name,
        ProjectRelease.id != exclude_id,
    ).first():
        raise HTTPException(status_code=409, detail=f"'{name}' adında bir sürüm zaten var")
    return name


@router.get("/", response_model=List[ProjectReleaseOut])
def list_releases(
    project_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _assert_member(project_id, current_user, db)
    releases = (
        db.query(ProjectRelease)
        .filter(ProjectRelease.project_id == project_id)
        .order_by(ProjectRelease.created_at.desc(), ProjectRelease.id.desc())
        .all()
    )
    return [_out(r) for r in releases]


@router.post("/", response_model=ProjectReleaseOut, status_code=status.HTTP_201_CREATED)
def create_release(
    project_id: int,
    body: ProjectReleaseCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _assert_member(project_id, current_user, db, ProjectRole.EDITOR)
    r = ProjectRelease(
        project_id=project_id,
        name=_assert_unique_name(project_id, body.name, db),
        note=body.note.strip(),
    )
    # Varsayılan: her arayüzün en güncel kaydedilmiş versiyonu
    for iface in db.query(Interface).filter(Interface.project_id == project_id).all():
        latest = latest_version(iface)
        if latest:
            r.entries.append(ProjectReleaseEntry(interface_id=iface.id, interface_version_id=latest.id))
    db.add(r)
    db.commit()
    db.refresh(r)
    return _out(r)


@router.get("/{release_id}", response_model=ProjectReleaseOut)
def get_release(
    project_id: int,
    release_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _assert_member(project_id, current_user, db)
    return _out(_get_release(project_id, release_id, db))


@router.patch("/{release_id}", response_model=ProjectReleaseOut)
def update_release(
    project_id: int,
    release_id: int,
    body: ProjectReleaseUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _assert_member(project_id, current_user, db, ProjectRole.EDITOR)
    r = _get_release(project_id, release_id, db)
    if body.name is not None:
        r.name = _assert_unique_name(project_id, body.name, db, exclude_id=r.id)
    if body.note is not None:
        r.note = body.note.strip()
    db.commit()
    db.refresh(r)
    return _out(r)


@router.delete("/{release_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_release(
    project_id: int,
    release_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _assert_member(project_id, current_user, db, ProjectRole.EDITOR)
    db.delete(_get_release(project_id, release_id, db))
    db.commit()


@router.put("/{release_id}/entries", response_model=ProjectReleaseOut)
def update_entries(
    project_id: int,
    release_id: int,
    body: ReleaseEntriesUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _assert_member(project_id, current_user, db, ProjectRole.EDITOR)
    r = _get_release(project_id, release_id, db)
    by_iface = {e.interface_id: e for e in r.entries}

    for item in body.entries:
        iface = db.query(Interface).filter(
            Interface.id == item.interface_id, Interface.project_id == project_id
        ).first()
        if not iface:
            raise HTTPException(status_code=422, detail=f"Arayüz {item.interface_id} bu projede yok")
        existing = by_iface.get(iface.id)
        if item.interface_version_id is None:
            if existing:
                r.entries.remove(existing)
            continue
        v = db.query(InterfaceVersion).filter(
            InterfaceVersion.id == item.interface_version_id,
            InterfaceVersion.interface_id == iface.id,
        ).first()
        if not v:
            raise HTTPException(status_code=422,
                                detail=f"Versiyon {item.interface_version_id} '{iface.name}' arayüzüne ait değil")
        if existing:
            existing.interface_version_id = v.id
        else:
            r.entries.append(ProjectReleaseEntry(interface_id=iface.id, interface_version_id=v.id))

    r.updated_at = _utcnow()
    db.commit()
    db.refresh(r)
    return _out(r)
