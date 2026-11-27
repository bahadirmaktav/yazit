"""Versiyon durumu ve taslak bilgisi — router'ların ortak kullandığı yardımcılar."""

from __future__ import annotations

import json
from typing import Any, Dict, List, Optional

from sqlalchemy.orm import Session

from app.models.models import CustomType, Interface, InterfaceVersion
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
