"""Versiyon durumu ve taslak bilgisi — router'ların ortak kullandığı yardımcılar."""

from __future__ import annotations

import json
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

from sqlalchemy.orm import Session

from app.codegen.generator import InterfaceSource
from app.models.models import (
    Component, CustomType, CustomTypeKind, Interface, InterfaceVersion, Message, MessageDirection,
    Parameter, ProjectRelease, Service, TypeField,
)
from app.versioning.contract import (
    _type_entry, build_contract, changed_shared_types, contract_hash, contract_type_names,
    diff_contracts, validate_interface,
)


def project_custom_types(project_id: int, db: Session) -> List[CustomType]:
    return db.query(CustomType).filter(CustomType.project_id == project_id).all()


def latest_version(iface: Interface) -> Optional[InterfaceVersion]:
    return max(iface.versions, key=lambda v: v.number) if iface.versions else None


def interface_out(iface: Interface, custom_types: List[CustomType]) -> Dict[str, Any]:
    latest = latest_version(iface)
    current = contract_hash(build_contract(iface, custom_types))
    return {
        "id": iface.id,
        "project_id": iface.project_id,
        "name": iface.name,
        "component_a_id": iface.component_a_id,
        "component_b_id": iface.component_b_id,
        "latest_version": latest.number if latest else None,
        "has_draft_changes": latest is None or latest.contract_hash != current,
        "latest_version_date": iso_utc(latest.created_at) if latest else None,
        "contract_hash": current,
    }


def draft_info(iface: Interface, db: Session) -> Dict[str, Any]:
    custom_types = project_custom_types(iface.project_id, db)
    contract = build_contract(iface, custom_types)
    current = contract_hash(contract)
    latest = latest_version(iface)
    old = json.loads(latest.contract) if latest else None

    changed_types = changed_shared_types(old, contract)
    affected = []
    if changed_types:
        others = db.query(Interface).filter(
            Interface.project_id == iface.project_id, Interface.id != iface.id
        ).all()
        for other in others:
            shared = sorted(changed_types & contract_type_names(build_contract(other, custom_types)))
            if shared:
                affected.append({"id": other.id, "name": other.name, "types": shared})

    return {
        "has_changes": latest is None or latest.contract_hash != current,
        "latest_version": latest.number if latest else None,
        "suggested_number": (latest.number + 1) if latest else 1,
        "contract": contract,
        "contract_hash": current,
        "changes": diff_contracts(old, contract),
        "issues": validate_interface(iface, custom_types),
        "affected_interfaces": affected,
    }


def iso_utc(dt: Optional[datetime]) -> str:
    """DB'deki zamanı UTC ISO-8601 'Z' biçimine çevirir (SQLite tz bilgisini kaybeder)."""
    if dt is None:
        return ""
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def live_source(iface: Interface, custom_types: List[CustomType]) -> Tuple[InterfaceSource, bool]:
    """Güncel halden üretim girdisi. Güncel hal son versiyonla aynıysa o versiyonun
    numarası/tarihi gömülür, değilse versiyon 0 (taslak). İkinci değer: taslak mı."""
    contract = build_contract(iface, custom_types)
    h = contract_hash(contract)
    latest = latest_version(iface)
    if latest is not None and latest.contract_hash == h:
        return InterfaceSource(contract, latest.number, iso_utc(latest.created_at), h), False
    return InterfaceSource(contract, 0, "", h), True


def codegen_sources(
    project_id: int, component: Component, release_id: Optional[int], db: Session,
) -> Dict[str, Any]:
    """Bir bileşenin kod üretim girdileri ve UI'a gösterilecek özet.

    release_id None → güncel hal; aksi halde o sürümdeki versiyon snapshot'ları
    (sürümde olmayan arayüzler atlanır). Bulunamayan sürümde LookupError.
    """
    interfaces = db.query(Interface).filter(
        Interface.project_id == project_id,
        (Interface.component_a_id == component.id) | (Interface.component_b_id == component.id),
    ).order_by(Interface.id).all()

    sources: List[InterfaceSource] = []
    summary: List[Dict[str, Any]] = []
    skipped: List[str] = []
    source: Dict[str, Any] = {"kind": "live"}

    if release_id is None:
        custom_types = project_custom_types(project_id, db)
        for iface in interfaces:
            src, draft = live_source(iface, custom_types)
            sources.append(src)
            summary.append({"interface_id": iface.id, "name": iface.name, "version": src.version,
                            "version_date": src.version_date, "contract_hash": src.contract_hash,
                            "draft": draft})
    else:
        release = db.query(ProjectRelease).filter(
            ProjectRelease.id == release_id, ProjectRelease.project_id == project_id
        ).first()
        if release is None:
            raise LookupError("Sürüm bulunamadı")
        source = {"kind": "release", "release_id": release.id, "release_name": release.name}
        by_iface = {e.interface_id: e.interface_version for e in release.entries}
        for iface in interfaces:
            v = by_iface.get(iface.id)
            if v is None:
                skipped.append(iface.name)
                continue
            contract = json.loads(v.contract)
            sources.append(InterfaceSource(contract, v.number, iso_utc(v.created_at), v.contract_hash))
            summary.append({"interface_id": iface.id, "name": contract["interface"]["name"],
                            "version": v.number, "version_date": iso_utc(v.created_at),
                            "contract_hash": v.contract_hash, "draft": False})

    manifest = {
        "component": component.name,
        "source": source,
        "interfaces": [
            {"name": s["name"], "version": s["version"], "version_date": s["version_date"],
             "contract_hash": s["contract_hash"]}
            for s in summary
        ],
    }
    return {"sources": sources, "source": source, "interfaces": summary,
            "skipped": skipped, "manifest": manifest}


# ---------------------------------------------------------------------------
# Taslağı geri alma
# ---------------------------------------------------------------------------

class RestoreError(Exception):
    """Snapshot güncel hale uygulanamadı (mesaj ID'si başka yerde, hash tutmadı vb.)."""


def _types_to_restore(snapshot: Dict[str, Any], custom_types: List[CustomType]) -> List[str]:
    """Snapshot'taki tanımından farklı olan ya da projede artık olmayan tipler."""
    by_name = {ct.name: ct for ct in custom_types}
    return [t["name"] for t in snapshot["types"]
            if t["name"] not in by_name or _type_entry(by_name[t["name"]]) != t]


def discard_preview(iface: Interface, db: Session) -> Dict[str, Any]:
    """Güncel hali son versiyona döndürmenin etkisi (DB'ye dokunmaz)."""
    latest = latest_version(iface)
    if latest is None:
        raise LookupError("Bu arayüzün kaydedilmiş bir versiyonu yok")
    custom_types = project_custom_types(iface.project_id, db)
    snapshot = json.loads(latest.contract)
    live = build_contract(iface, custom_types)

    types = set(_types_to_restore(snapshot, custom_types))
    renamed = {
        comp.id: (comp.name, snapshot[side]["name"])
        for side, comp in (("component_a", iface.component_a), ("component_b", iface.component_b))
        if comp.name != snapshot[side]["name"]
    }

    affected = []
    others = db.query(Interface).filter(
        Interface.project_id == iface.project_id, Interface.id != iface.id
    ).order_by(Interface.id).all()
    for other in others:
        reasons = []
        shared = sorted(types & contract_type_names(build_contract(other, custom_types)))
        if shared:
            reasons.append(f"{', '.join(shared)} tipi eski tanımına döner")
        for cid in (other.component_a_id, other.component_b_id):
            if cid in renamed:
                reasons.append(f"{renamed[cid][0]} bileşeninin adı {renamed[cid][1]} olur")
        if reasons:
            affected.append({"id": other.id, "name": other.name, "reasons": reasons})

    return {
        "version": latest.number,
        "has_changes": latest.contract_hash != contract_hash(live),
        "changes": diff_contracts(snapshot, live),
        "restored_types": sorted(types),
        "affected_interfaces": affected,
    }


def restore_interface(iface: Interface, version: InterfaceVersion, db: Session) -> None:
    """Arayüzün güncel halini version snapshot'ına döndürür (commit çağıranda).

    Servis/mesaj/parametreler baştan yazılır; mesajlar snapshot'taki ID'leriyle geri
    gelir (senaryolar ve üretilmiş kod aynı ID'leri kullanır). Snapshot'taki tipler
    projede adlarıyla eşlenip tanımları geri yazılır (yoksa oluşturulur); başka
    tiplere dokunulmaz. Bileşen ve arayüz adları da snapshot'takine döner.
    """
    snapshot = json.loads(version.contract)
    project_id = iface.project_id

    iface.name = snapshot["interface"]["name"]
    for side, comp in (("component_a", iface.component_a), ("component_b", iface.component_b)):
        comp.name = snapshot[side]["name"]

    by_name = {ct.name: ct for ct in project_custom_types(project_id, db)}
    for name in _types_to_restore(snapshot, list(by_name.values())):
        t = next(t for t in snapshot["types"] if t["name"] == name)
        ct = by_name.get(name)
        if ct is None:
            ct = CustomType(project_id=project_id, name=name, kind=CustomTypeKind(t["kind"]))
            db.add(ct)
        ct.kind = CustomTypeKind(t["kind"])
        ct.base_type = t.get("base_type")
        ct.fields.clear()
        for order, f in enumerate(t["fields"]):
            if t["kind"] == "ENUM":
                field = TypeField(name=f["name"], int_value=f["value"], order=order)
            elif t["kind"] == "BITFIELD":
                field = TypeField(name=f["name"], bit_width=f["bit_width"], order=order)
            else:
                field = TypeField(name=f["name"], type_name=f["type"], collection_kind=f["collection"],
                                  array_size=f["array_size"], default_value=f["default"], order=order)
            ct.fields.append(field)

    message_ids = [m["id"] for svc in snapshot["services"] for m in svc["messages"]]
    clash = next((m for m in db.query(Message).filter(Message.id.in_(message_ids)).all()
                  if m.service.interface_id != iface.id), None)
    if clash is not None:
        raise RestoreError(f"Mesaj ID'si {clash.id} başka bir arayüzde kullanılıyor")

    iface.services.clear()
    db.flush()
    for svc in snapshot["services"]:
        service = Service(name=svc["name"])
        iface.services.append(service)
        for order, m in enumerate(svc["messages"]):
            msg = Message(id=m["id"], name=m["name"], direction=MessageDirection(m["direction"]), order=order)
            for porder, p in enumerate(m["params"]):
                msg.parameters.append(Parameter(name=p["name"], type_name=p["type"], order=porder,
                                                collection_kind=p["collection"], array_size=p["array_size"]))
            service.messages.append(msg)
        db.flush()  # servisler snapshot sırasıyla ID alsın

    db.flush()
    db.expire_all()
    restored = contract_hash(build_contract(iface, project_custom_types(project_id, db)))
    if restored != version.contract_hash:
        raise RestoreError("Geri alınan hal v{} ile birebir aynı çıkmadı".format(version.number))
