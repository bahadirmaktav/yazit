"""
Arayüz sözleşmesi: versiyon snapshot'ı, hash, fark ve doğrulama.

Sözleşme, bir arayüzün üretilen koda ve wire formatına yansıyan her şeyidir:
bileşen adları, servisler, mesajlar (ID dahil), parametreler ve arayüzün dolaylı
olarak kullandığı custom type'ların tam tanımları. Ortak bir tip değişince onu
kullanan her arayüzün hash'i değişir.
"""

from __future__ import annotations

import hashlib
import json
import re
from typing import Any, Dict, Iterable, List, Optional, Set

from app.models.models import CustomType, Interface

CONTRACT_SCHEMA = 1

# Mesaj ID'leri uint16; üst aralık sistem mesajlarına (versiyon el sıkışması vb.) ayrıldı.
RESERVED_MESSAGE_ID_MIN = 0xFF00

PRIMITIVES = {
    "uint8", "uint16", "uint32", "uint64",
    "int8", "int16", "int32", "int64",
    "float", "double", "bool", "string",
}
INTEGER_BITS = {
    "uint8": 8, "uint16": 16, "uint32": 32, "uint64": 64,
    "int8": 8, "int16": 16, "int32": 32, "int64": 64,
}

_IDENT_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")
_CPP_KEYWORDS = {
    "alignas", "alignof", "and", "and_eq", "asm", "auto", "bitand", "bitor", "bool", "break",
    "case", "catch", "char", "char16_t", "char32_t", "char8_t", "class", "compl", "concept",
    "const", "consteval", "constexpr", "constinit", "const_cast", "continue", "co_await",
    "co_return", "co_yield", "decltype", "default", "delete", "do", "double", "dynamic_cast",
    "else", "enum", "explicit", "export", "extern", "false", "float", "for", "friend", "goto",
    "if", "inline", "int", "long", "mutable", "namespace", "new", "noexcept", "not", "not_eq",
    "nullptr", "operator", "or", "or_eq", "private", "protected", "public", "register",
    "reinterpret_cast", "requires", "return", "short", "signed", "sizeof", "static",
    "static_assert", "static_cast", "struct", "switch", "template", "this", "thread_local",
    "throw", "true", "try", "typedef", "typeid", "typename", "union", "unsigned", "using",
    "virtual", "void", "volatile", "wchar_t", "while", "xor", "xor_eq",
}


# ---------------------------------------------------------------------------
# Sözleşme ve hash
# ---------------------------------------------------------------------------

def _type_closure(root_names: Iterable[str], types_by_name: Dict[str, CustomType]) -> List[CustomType]:
    """root_names'in dolaylı olarak kullandığı custom type'lar (ada göre sıralı).

    Sıra DB ID'sine bağlı olmamalı: bir tip silinip aynı tanımla yeniden oluşturulursa
    (ör. taslak geri alınırken) sözleşme ve hash değişmemeli."""
    seen: Set[str] = set()
    stack = [n for n in root_names if n in types_by_name]
    while stack:
        name = stack.pop()
        if name in seen:
            continue
        seen.add(name)
        for f in types_by_name[name].fields:
            if f.type_name and f.type_name in types_by_name and f.type_name not in seen:
                stack.append(f.type_name)
    return sorted((types_by_name[n] for n in seen), key=lambda ct: ct.name)


def _param_names(iface: Interface) -> List[str]:
    return [p.type_name for svc in iface.services for m in svc.messages for p in m.parameters]


def _type_entry(ct: CustomType) -> Dict[str, Any]:
    fields = []
    for f in sorted(ct.fields, key=lambda x: (x.order or 0, x.id)):
        if ct.kind.value == "ENUM":
            fields.append({"name": f.name, "value": f.int_value})
        elif ct.kind.value == "BITFIELD":
            fields.append({"name": f.name, "bit_width": f.bit_width})
        else:
            fields.append({
                "name": f.name,
                "type": f.type_name,
                "collection": f.collection_kind,
                "array_size": f.array_size,
                "default": f.default_value,
            })
    entry: Dict[str, Any] = {"name": ct.name, "kind": ct.kind.value, "fields": fields}
    if ct.kind.value != "STRUCT":
        entry["base_type"] = ct.base_type or "uint8"
    return entry


def build_contract(iface: Interface, custom_types: List[CustomType]) -> Dict[str, Any]:
    types_by_name = {ct.name: ct for ct in custom_types}
    services = []
    for svc in sorted(iface.services, key=lambda s: s.id):
        messages = []
        for m in sorted(svc.messages, key=lambda x: (x.order or 0, x.id)):
            messages.append({
                "id": m.id,
                "name": m.name,
                "direction": m.direction.value,
                "params": [
                    {
                        "name": p.name,
                        "type": p.type_name,
                        "collection": p.collection_kind,
                        "array_size": p.array_size,
                    }
                    for p in sorted(m.parameters, key=lambda x: (x.order or 0, x.id))
                ],
            })
        services.append({"name": svc.name, "messages": messages})

    return {
        "schema": CONTRACT_SCHEMA,
        "interface": {"id": iface.id, "name": iface.name},
        "component_a": {"id": iface.component_a.id, "name": iface.component_a.name},
        "component_b": {"id": iface.component_b.id, "name": iface.component_b.name},
        "services": services,
        "types": [_type_entry(ct) for ct in _type_closure(_param_names(iface), types_by_name)],
    }


def normalize_contract(contract: Dict[str, Any]) -> Dict[str, Any]:
    """Eski snapshot'ları güncel kanonik biçime getirir (tipler ada göre sıralı)."""
    return {**contract, "types": sorted(contract.get("types", []), key=lambda t: t["name"])}


def canonical_json(contract: Dict[str, Any]) -> str:
    return json.dumps(contract, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def contract_hash(contract: Dict[str, Any]) -> str:
    return hashlib.sha256(canonical_json(contract).encode("utf-8")).hexdigest()


def contract_type_names(contract: Dict[str, Any]) -> Set[str]:
    return {t["name"] for t in contract.get("types", [])}


# ---------------------------------------------------------------------------
# Fark
# ---------------------------------------------------------------------------

def _change(kind: str, target: str, name: str, detail: str = "") -> Dict[str, str]:
    return {"kind": kind, "target": target, "name": name, "detail": detail}


def _describe_params(params: List[Dict[str, Any]]) -> str:
    def one(p: Dict[str, Any]) -> str:
        t = p["type"]
        if p["collection"] == "list":
            t = f"list<{t}>"
        elif p["collection"] == "array":
            t = f"array<{t}, {p['array_size']}>"
        return f"{p['name']}: {t}"
    return "(" + ", ".join(one(p) for p in params) + ")"


def diff_contracts(old: Optional[Dict[str, Any]], new: Dict[str, Any]) -> List[Dict[str, str]]:
    """old → new değişikliklerinin düz listesi. old None ise her şey yeni sayılır."""
    changes: List[Dict[str, str]] = []
    old = old or {"interface": {}, "component_a": {}, "component_b": {}, "services": [], "types": []}

    if old["interface"].get("name") not in (None, new["interface"]["name"]):
        changes.append(_change("changed", "interface", new["interface"]["name"],
                               f"ad: {old['interface']['name']} → {new['interface']['name']}"))
    for side in ("component_a", "component_b"):
        o, n = old[side].get("name"), new[side]["name"]
        if o is not None and o != n:
            changes.append(_change("changed", "component", n, f"ad: {o} → {n}"))

    old_svcs = {s["name"] for s in old["services"]}
    new_svcs = {s["name"] for s in new["services"]}
    for name in sorted(new_svcs - old_svcs):
        changes.append(_change("added", "service", name))
    for name in sorted(old_svcs - new_svcs):
        changes.append(_change("removed", "service", name))

    def msgs(c: Dict[str, Any]) -> Dict[int, Dict[str, Any]]:
        return {m["id"]: {**m, "service": s["name"]} for s in c["services"] for m in s["messages"]}

    old_msgs, new_msgs = msgs(old), msgs(new)
    for mid, m in new_msgs.items():
        label = f"{m['service']}/{m['name']}"
        if mid not in old_msgs:
            changes.append(_change("added", "message", label, _describe_params(m["params"])))
            continue
        o = old_msgs[mid]
        details = []
        if o["name"] != m["name"]:
            details.append(f"ad: {o['name']} → {m['name']}")
        if o["service"] != m["service"]:
            details.append(f"servis: {o['service']} → {m['service']}")
        if o["direction"] != m["direction"]:
            details.append("yön değişti")
        if o["params"] != m["params"]:
            details.append(f"parametreler: {_describe_params(o['params'])} → {_describe_params(m['params'])}")
        if details:
            changes.append(_change("changed", "message", label, "; ".join(details)))
    for mid, o in old_msgs.items():
        if mid not in new_msgs:
            changes.append(_change("removed", "message", f"{o['service']}/{o['name']}"))

    # Mesaj sırası: kodda yalnızca bildirim sırasını etkiler
    def order(c: Dict[str, Any]) -> Dict[str, List[int]]:
        return {s["name"]: [m["id"] for m in s["messages"]] for s in c["services"]}
    oo, no = order(old), order(new)
    for svc, ids in no.items():
        common = [i for i in ids if i in oo.get(svc, [])]
        old_common = [i for i in oo.get(svc, []) if i in ids]
        if common != old_common:
            changes.append(_change("changed", "service", svc, "mesaj sırası değişti"))

    old_types = {t["name"]: t for t in old["types"]}
    new_types = {t["name"]: t for t in new["types"]}
    for name, t in new_types.items():
        if name not in old_types:
            changes.append(_change("added", "type", name, t["kind"]))
        elif old_types[name] != t:
            changes.append(_change("changed", "type", name, "tanım değişti"))
    for name in old_types:
        if name not in new_types:
            changes.append(_change("removed", "type", name))

    return changes


def changed_shared_types(old: Optional[Dict[str, Any]], new: Dict[str, Any]) -> Set[str]:
    """Her iki sözleşmede de bulunan ama tanımı değişmiş tipler."""
    if not old:
        return set()
    old_types = {t["name"]: t for t in old["types"]}
    return {t["name"] for t in new["types"] if t["name"] in old_types and old_types[t["name"]] != t}


# ---------------------------------------------------------------------------
# Doğrulama
# ---------------------------------------------------------------------------

def _issue(level: str, path: str, message: str) -> Dict[str, str]:
    return {"level": level, "path": path, "message": message}


def _check_ident(name: str, path: str, what: str, issues: List[Dict[str, str]]) -> None:
    if not name or not _IDENT_RE.match(name):
        issues.append(_issue("error", path, f"{what} adı geçerli bir C++ tanımlayıcısı değil: '{name}'"))
    elif name in _CPP_KEYWORDS:
        issues.append(_issue("error", path, f"{what} adı bir C++ anahtar kelimesi: '{name}'"))


def _check_collection(kind: Optional[str], size: Optional[int], path: str,
                      issues: List[Dict[str, str]]) -> None:
    if kind not in (None, "list", "array"):
        issues.append(_issue("error", path, f"Geçersiz koleksiyon türü: '{kind}'"))
    if kind == "array" and (size is None or size < 1):
        issues.append(_issue("error", path, "array için 1 veya daha büyük bir boyut gerekli"))


def _dupes(names: Iterable[str]) -> Set[str]:
    seen: Set[str] = set()
    out: Set[str] = set()
    for n in names:
        (out if n in seen else seen).add(n)
    return out


def validate_interface(iface: Interface, custom_types: List[CustomType]) -> List[Dict[str, str]]:
    """Kodu derlenemez ya da wire'ı belirsiz yapan durumlar (error) ve uyarılar (warning)."""
    issues: List[Dict[str, str]] = []
    types_by_name = {ct.name: ct for ct in custom_types}

    def known(t: Optional[str]) -> bool:
        return bool(t) and (t in PRIMITIVES or t in types_by_name)

    for comp in (iface.component_a, iface.component_b):
        _check_ident(comp.name, comp.name, "Bileşen", issues)

    if not iface.services:
        issues.append(_issue("warning", iface.name, "Arayüzde hiç servis yok"))
    for name in sorted(_dupes(s.name for s in iface.services)):
        issues.append(_issue("error", name, f"Aynı ada sahip birden çok servis: '{name}'"))

    for svc in iface.services:
        _check_ident(svc.name, svc.name, "Servis", issues)
        if not svc.messages:
            issues.append(_issue("warning", svc.name, "Serviste hiç mesaj yok"))
        for name in sorted(_dupes(m.name for m in svc.messages)):
            issues.append(_issue("error", f"{svc.name}/{name}", f"Serviste aynı ada sahip birden çok mesaj: '{name}'"))
        for m in svc.messages:
            mpath = f"{svc.name}/{m.name}"
            _check_ident(m.name, mpath, "Mesaj", issues)
            if m.id is not None and m.id >= RESERVED_MESSAGE_ID_MIN:
                issues.append(_issue("error", mpath,
                                     f"Mesaj ID'si {m.id} sistem mesajlarına ayrılmış aralıkta (≥ 0x{RESERVED_MESSAGE_ID_MIN:X})"))
            for name in sorted(_dupes(p.name for p in m.parameters)):
                issues.append(_issue("error", mpath, f"Aynı ada sahip birden çok parametre: '{name}'"))
            for p in m.parameters:
                ppath = f"{mpath}.{p.name}"
                _check_ident(p.name, ppath, "Parametre", issues)
                _check_collection(p.collection_kind, p.array_size, ppath, issues)
                if not known(p.type_name):
                    issues.append(_issue("error", ppath, f"Tanımsız tip: '{p.type_name}'"))

    used = _type_closure(_param_names(iface), types_by_name)
    for ct in used:
        tpath = ct.name
        _check_ident(ct.name, tpath, "Tip", issues)
        if sum(1 for other in custom_types if other.name == ct.name) > 1:
            issues.append(_issue("error", tpath, f"Aynı ada sahip birden çok tip: '{ct.name}'"))
        for name in sorted(_dupes(f.name for f in ct.fields)):
            issues.append(_issue("error", tpath, f"Tipte aynı ada sahip birden çok alan: '{name}'"))
        for f in ct.fields:
            _check_ident(f.name, f"{tpath}.{f.name}", "Alan", issues)

        kind = ct.kind.value
        if kind in ("ENUM", "BITFIELD"):
            base = ct.base_type or "uint8"
            if base not in INTEGER_BITS:
                issues.append(_issue("error", tpath, f"Taban tip bir tamsayı olmalı: '{base}'"))
        if kind == "ENUM":
            values = [f.int_value for f in ct.fields if f.int_value is not None]
            for v in sorted(_dupes(str(v) for v in values)):
                issues.append(_issue("error", tpath, f"Enum'da tekrarlanan değer: {v}"))
        elif kind == "BITFIELD":
            total = sum((f.bit_width or 1) for f in ct.fields)
            bits = INTEGER_BITS.get(ct.base_type or "uint8")
            if bits is not None and total > bits:
                issues.append(_issue("error", tpath,
                                     f"Bit genişlikleri toplamı ({total}) taban tipin bit sayısını ({bits}) aşıyor"))
        else:
            for f in ct.fields:
                fpath = f"{tpath}.{f.name}"
                _check_collection(f.collection_kind, f.array_size, fpath, issues)
                if not known(f.type_name):
                    issues.append(_issue("error", fpath, f"Tanımsız tip: '{f.type_name}'"))

    # Struct'ın kendisini değer olarak (skalar ya da array) içermesi derlenemez.
    def by_value_deps(ct: CustomType) -> Set[str]:
        if ct.kind.value != "STRUCT":
            return set()
        return {f.type_name for f in ct.fields
                if f.type_name in types_by_name and f.collection_kind != "list"}

    for ct in used:
        if ct.kind.value != "STRUCT":
            continue
        stack, seen = list(by_value_deps(ct)), set()
        while stack:
            n = stack.pop()
            if n == ct.name:
                issues.append(_issue("error", ct.name, f"'{ct.name}' kendisini değer olarak içeriyor (döngü)"))
                break
            if n in seen:
                continue
            seen.add(n)
            stack.extend(by_value_deps(types_by_name[n]))

    return issues
