import json
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.auth.jwt import get_current_user
from app.database import get_db
from app.models.models import (
    Component, ComponentScenarioEntry, ProjectMembership, ScenarioKind, TestScenario, User,
)
from app.schemas.schemas import (
    ScenarioEntryCreate, ScenarioEntryOut, ScenarioEntryReorder,
    TestScenarioCreate, TestScenarioOut, TestScenarioUpdate,
)

router = APIRouter(prefix="/projects/{project_id}", tags=["scenarios"])


def _assert_member(project_id: int, user: User, db: Session):
    if not db.query(ProjectMembership).filter(
        ProjectMembership.project_id == project_id,
        ProjectMembership.user_id == user.id,
    ).first():
        raise HTTPException(status_code=404, detail="Proje bulunamadı")


def _get_component_or_404(component_id: int, project_id: int, db: Session) -> Component:
    comp = db.query(Component).filter(
        Component.id == component_id, Component.project_id == project_id
    ).first()
    if not comp:
        raise HTTPException(status_code=404, detail="Bileşen bulunamadı")
    return comp


def _get_scenario_or_404(scenario_id: int, project_id: int, db: Session) -> TestScenario:
    sc = db.query(TestScenario).filter(
        TestScenario.id == scenario_id, TestScenario.project_id == project_id
    ).first()
    if not sc:
        raise HTTPException(status_code=404, detail="Senaryo bulunamadı")
    return sc


def _out(sc: TestScenario) -> TestScenarioOut:
    try:
        steps = json.loads(sc.steps or "[]")
    except ValueError:
        steps = []
    return TestScenarioOut(
        id=sc.id, project_id=sc.project_id, kind=sc.kind,
        component_id=sc.component_id, name=sc.name,
        steps=steps if isinstance(steps, list) else [],
    )


def _next_entry_order(component_id: int, db: Session) -> int:
    current = db.query(func.max(ComponentScenarioEntry.order)).filter(
        ComponentScenarioEntry.component_id == component_id
    ).scalar()
    return 0 if current is None else current + 1


# ---------------------------------------------------------------------------
# Scenarios
# ---------------------------------------------------------------------------

@router.get("/scenarios/", response_model=List[TestScenarioOut])
def list_scenarios(
    project_id: int,
    kind: Optional[ScenarioKind] = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _assert_member(project_id, current_user, db)
    q = db.query(TestScenario).filter(TestScenario.project_id == project_id)
    if kind is not None:
        q = q.filter(TestScenario.kind == kind)
    return [_out(sc) for sc in q.order_by(TestScenario.id).all()]


@router.post("/scenarios/", response_model=TestScenarioOut, status_code=status.HTTP_201_CREATED)
def create_scenario(
    project_id: int,
    body: TestScenarioCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _assert_member(project_id, current_user, db)
    component_id = None
    if body.kind == ScenarioKind.COMPONENT:
        if body.component_id is None:
            raise HTTPException(status_code=422, detail="COMPONENT senaryosu için component_id gerekli")
        component_id = _get_component_or_404(body.component_id, project_id, db).id
    sc = TestScenario(
        project_id=project_id, kind=body.kind, component_id=component_id,
        name=body.name, steps=json.dumps(body.steps),
    )
    db.add(sc)
    db.flush()
    if component_id is not None:
        # Bileşen senaryosu sahibinin kartında otomatik listelenir
        db.add(ComponentScenarioEntry(
            component_id=component_id, scenario_id=sc.id,
            order=_next_entry_order(component_id, db),
        ))
    db.commit()
    db.refresh(sc)
    return _out(sc)


@router.patch("/scenarios/{scenario_id}", response_model=TestScenarioOut)
def update_scenario(
    project_id: int,
    scenario_id: int,
    body: TestScenarioUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _assert_member(project_id, current_user, db)
    sc = _get_scenario_or_404(scenario_id, project_id, db)
    if body.name is not None:
        sc.name = body.name
    if body.steps is not None:
        sc.steps = json.dumps(body.steps)
    db.commit()
    db.refresh(sc)
    return _out(sc)


@router.delete("/scenarios/{scenario_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_scenario(
    project_id: int,
    scenario_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _assert_member(project_id, current_user, db)
    sc = _get_scenario_or_404(scenario_id, project_id, db)
    db.delete(sc)  # bağlı kart girişleri cascade ile silinir
    db.commit()


# ---------------------------------------------------------------------------
# Component scenario entries (kart listesi)
# ---------------------------------------------------------------------------

@router.get("/components/{component_id}/scenario-entries/", response_model=List[ScenarioEntryOut])
def list_entries(
    project_id: int,
    component_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _assert_member(project_id, current_user, db)
    _get_component_or_404(component_id, project_id, db)
    return db.query(ComponentScenarioEntry).filter(
        ComponentScenarioEntry.component_id == component_id
    ).order_by(ComponentScenarioEntry.order, ComponentScenarioEntry.id).all()


@router.post("/components/{component_id}/scenario-entries/", response_model=ScenarioEntryOut,
             status_code=status.HTTP_201_CREATED)
def link_system_scenario(
    project_id: int,
    component_id: int,
    body: ScenarioEntryCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _assert_member(project_id, current_user, db)
    _get_component_or_404(component_id, project_id, db)
    sc = _get_scenario_or_404(body.scenario_id, project_id, db)
    if sc.kind != ScenarioKind.SYSTEM:
        raise HTTPException(status_code=422, detail="Yalnızca sistem senaryoları karta bağlanabilir")
    if db.query(ComponentScenarioEntry).filter(
        ComponentScenarioEntry.component_id == component_id,
        ComponentScenarioEntry.scenario_id == sc.id,
    ).first():
        raise HTTPException(status_code=409, detail="Senaryo bu bileşene zaten ekli")
    entry = ComponentScenarioEntry(
        component_id=component_id, scenario_id=sc.id,
        order=_next_entry_order(component_id, db),
    )
    db.add(entry)
    db.commit()
    db.refresh(entry)
    return entry


@router.put("/components/{component_id}/scenario-entries/order", response_model=List[ScenarioEntryOut])
def reorder_entries(
    project_id: int,
    component_id: int,
    body: ScenarioEntryReorder,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _assert_member(project_id, current_user, db)
    _get_component_or_404(component_id, project_id, db)
    entries = db.query(ComponentScenarioEntry).filter(
        ComponentScenarioEntry.component_id == component_id
    ).all()
    by_id = {e.id: e for e in entries}
    if set(body.ids) != set(by_id):
        raise HTTPException(status_code=422, detail="ids bileşenin tüm senaryo girişlerini içermeli")
    for i, eid in enumerate(body.ids):
        by_id[eid].order = i
    db.commit()
    return sorted(entries, key=lambda e: e.order)


@router.delete("/components/{component_id}/scenario-entries/{entry_id}",
               status_code=status.HTTP_204_NO_CONTENT)
def remove_entry(
    project_id: int,
    component_id: int,
    entry_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _assert_member(project_id, current_user, db)
    _get_component_or_404(component_id, project_id, db)
    entry = db.query(ComponentScenarioEntry).filter(
        ComponentScenarioEntry.id == entry_id,
        ComponentScenarioEntry.component_id == component_id,
    ).first()
    if not entry:
        raise HTTPException(status_code=404, detail="Senaryo girişi bulunamadı")
    sc = entry.scenario
    if sc.kind == ScenarioKind.COMPONENT:
        db.delete(sc)  # bileşen senaryosu yalnızca bu kartta yaşar
    else:
        db.delete(entry)  # sistem senaryosu yerinde kalır, yalnızca bağlantı kalkar
    db.commit()
