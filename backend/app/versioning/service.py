"""Versiyon durumu ve taslak bilgisi — router'ların ortak kullandığı yardımcılar."""

from __future__ import annotations

import json
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

from sqlalchemy.orm import Session

from app.codegen.generator import InterfaceSource
from app.models.models import Component, CustomType, Interface, InterfaceVersion, ProjectRelease
from app.versioning.contract import (
    build_contract, changed_shared_types, contract_hash, contract_type_names,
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
