"""Örnek proje: "Autonomous Robot System".

Yeni kayıt olan her kullanıcıya ve `py -m scripts.create_user <ad> <parola> --sample` ile verilir.
Yazit'ın özelliklerini tek projede gösterir:

- Tipler: ENUM (uint8 ve uint16 tabanlı, seyrek değerli), STRUCT (iç içe, list alanlı, varsayılanlı), BITFIELD
- Parametreler: primitifler, string, bool, custom type, `list`, sabit boyutlu `array`
- Versiyon geçmişi: üç adımda evrilen arayüzler (Control v1→v2→v3→v5, v4 bilerek atlanır; Vision v1→v4;
  VideoStream v3 yalnızca ortak tip değişikliğinden gelir). Değişiklikler: ekleme, yeniden adlandırma,
  tip/boyut değişikliği, silme, sıralama, varsayılan değer
- Proje sürümleri: 1.0.0, 1.1.0, 1.2.0-rc (karışık versiyonlar, VideoStream yok), 2.0.0
- Control'da kaydedilmemiş taslak ("Geri al" ve sürüm uyarıları denensin)
- Test Tool: üç bileşenin senaryoları (biri bilerek başarısız) ve sistem senaryoları (biri yalnızca kütüphanede)

Mesaj ID'leri global sayaçtan gelir; senaryolar en son haldeki ID'lerle yazılır. Commit etmez.
"""
from __future__ import annotations

import json
from typing import Any, Dict, List, Optional, Sequence, Tuple

from sqlalchemy.orm import Session

from app.models.models import (
    Component, ComponentScenarioEntry, CustomType, CustomTypeKind, Interface, InterfaceVersion, Message,
    MessageDirection, Parameter, Project, ProjectMembership, ProjectRelease, ProjectReleaseEntry, ProjectRole,
    ScenarioKind, Service, TestScenario, TypeField, User,
)
from app.versioning.contract import build_contract, canonical_json, contract_hash

PROJECT_NAME = "Autonomous Robot System"
PROJECT_DESCRIPTION = "Örnek proje: yer istasyonu, robot ve kamera modülü arasındaki haberleşme"

COMPONENTS = ["GroundStation", "Robot", "Camera"]
ENDPOINTS = {
    "Control": ("GroundStation", "Robot"),
    "Vision": ("Robot", "Camera"),
    "VideoStream": ("GroundStation", "Camera"),
}

# (parametre, tip[, koleksiyon[, boyut]])
ParamSpec = Tuple[Any, ...]

# v1 hali: arayüz -> {servis: [(mesaj, yön, [parametreler])]}
INITIAL: Dict[str, Dict[str, List[Tuple[str, str, List[ParamSpec]]]]] = {
    "Control": {
        "Motion": [
            ("MoveTo", "A_TO_B", [("target", "Pose"), ("speed", "float")]),
            ("Stop", "A_TO_B", []),
            ("SetMode", "A_TO_B", [("mode", "RobotMode")]),
            ("FollowPath", "A_TO_B", [("path", "Path")]),
            ("MoveCompleted", "B_TO_A", [("final_pose", "Pose"), ("success", "bool")]),
        ],
        "Status": [
            ("TelemetryUpdate", "B_TO_A", [("telemetry", "Telemetry")]),
            ("ErrorReport", "B_TO_A", [("code", "ErrorCode"), ("description", "string")]),
            ("Ping", "A_TO_B", [("seq", "uint32")]),
            ("Pong", "B_TO_A", [("seq", "uint32")]),
        ],
    },
    "Vision": {
        "Capture": [
            ("Configure", "A_TO_B", [("resolution", "CameraResolution"), ("fps", "uint8")]),
            ("TakeSnapshot", "A_TO_B", [("request_id", "uint32")]),
            ("SnapshotReady", "B_TO_A", [("request_id", "uint32"), ("image", "uint8", "list")]),
            ("ObstacleDetected", "B_TO_A", [("distance_m", "float"), ("bbox", "int16", "array", 4)]),
        ],
    },
    "VideoStream": {
        "Streaming": [
            ("StartStream", "A_TO_B", [("resolution", "CameraResolution")]),
            ("StopStream", "A_TO_B", []),
            ("StreamStatus", "B_TO_A", [("active", "bool"), ("bitrate_kbps", "uint32")]),
        ],
    },
}


class _Builder:
    """Ada göre ORM yardımcıları; snapshot alınmadan önce flush + expire edilir."""

    def __init__(self, db: Session, project: Project, user: User):
        self.db, self.project, self.user = db, project, user
        self.types: Dict[str, CustomType] = {}
        self.comps: Dict[str, Component] = {}
        self.ifaces: Dict[str, Interface] = {}
        self.services: Dict[Tuple[str, str], Service] = {}
        self.versions: Dict[Tuple[str, int], InterfaceVersion] = {}

    # ── tipler ────────────────────────────────────────────────────────────
    def enum(self, name: str, values: Sequence[Tuple[str, int]], base: str = "uint8") -> None:
        t = CustomType(project_id=self.project.id, name=name, kind=CustomTypeKind.ENUM, base_type=base)
        t.fields = [TypeField(name=n, int_value=v, order=i) for i, (n, v) in enumerate(values)]
        self.db.add(t)
        self.types[name] = t

    def bitfield(self, name: str, bits: Sequence[Tuple[str, int]], base: str = "uint8") -> None:
        t = CustomType(project_id=self.project.id, name=name, kind=CustomTypeKind.BITFIELD, base_type=base)
        t.fields = [TypeField(name=n, bit_width=w, order=i) for i, (n, w) in enumerate(bits)]
        self.db.add(t)
        self.types[name] = t

    def struct(self, name: str, fields: Sequence[Tuple[Any, ...]]) -> None:
        """fields: (ad, tip, varsayılan[, koleksiyon[, boyut]])"""
        t = CustomType(project_id=self.project.id, name=name, kind=CustomTypeKind.STRUCT)
        self.db.add(t)
        self.types[name] = t
        for f in fields:
            self.field(name, *f)

    def field(self, tname: str, name: str, type_name: Optional[str] = None, default: Optional[str] = None,
              kind: Optional[str] = None, size: Optional[int] = None, int_value: Optional[int] = None) -> TypeField:
        t = self.types[tname]
        f = TypeField(name=name, type_name=type_name, default_value=default, collection_kind=kind,
                      array_size=size, int_value=int_value, order=len(t.fields))
        t.fields.append(f)
        return f

    def get_field(self, tname: str, fname: str) -> TypeField:
        return next(f for f in self.types[tname].fields if f.name == fname)

    # ── arayüzler ─────────────────────────────────────────────────────────
    def interface(self, iname: str) -> Interface:
        a, b = ENDPOINTS[iname]
        iface = Interface(project_id=self.project.id, name=iname,
                          component_a_id=self.comps[a].id, component_b_id=self.comps[b].id)
        self.db.add(iface)
        self.ifaces[iname] = iface
        return iface

    def service(self, iname: str, sname: str) -> Service:
        key = (iname, sname)
        if key not in self.services:
            svc = Service(name=sname)
            self.ifaces[iname].services.append(svc)
            self.services[key] = svc
        return self.services[key]

    def message(self, iname: str, sname: str, mname: str, direction: str,
                params: Sequence[ParamSpec] = ()) -> Message:
        svc = self.service(iname, sname)
        msg = Message(name=mname, direction=MessageDirection(direction),
                      order=max((m.order for m in svc.messages), default=-1) + 1)
        for p in params:
            self.param(msg, *p)
        svc.messages.append(msg)
        return msg

    @staticmethod
    def param(msg: Message, name: str, type_name: str, kind: Optional[str] = None,
              size: Optional[int] = None) -> Parameter:
        p = Parameter(name=name, type_name=type_name, collection_kind=kind, array_size=size,
                      order=len(msg.parameters))
        msg.parameters.append(p)
        return p

    def msg(self, iname: str, sname: str, mname: str) -> Message:
        return next(m for m in self.services[(iname, sname)].messages if m.name == mname)

    def delete_message(self, iname: str, sname: str, mname: str) -> None:
        m = self.msg(iname, sname, mname)
        self.services[(iname, sname)].messages.remove(m)
        self.db.delete(m)

    # ── versiyon ve sürüm ────────────────────────────────────────────────
    def _sync(self) -> List[CustomType]:
        self.db.flush()
        self.db.expire_all()
        return list(self.types.values())

    def save(self, notes: Dict[str, str], numbers: Optional[Dict[str, int]] = None) -> None:
        custom_types = self._sync()
        for iname, note in notes.items():
            iface = self.ifaces[iname]
            latest = max((v.number for v in iface.versions), default=0)
            number = (numbers or {}).get(iname, latest + 1)
            contract = build_contract(iface, custom_types)
            v = InterfaceVersion(interface_id=iface.id, number=number, contract=canonical_json(contract),
                                 contract_hash=contract_hash(contract), note=note, created_by_id=self.user.id)
            self.db.add(v)
            self.db.flush()
            self.versions[(iname, number)] = v

    def release(self, name: str, note: str, picks: Dict[str, Optional[int]]) -> None:
        r = ProjectRelease(project_id=self.project.id, name=name, note=note)
        for iname, number in picks.items():
            if number is not None:
                r.entries.append(ProjectReleaseEntry(interface_id=self.ifaces[iname].id,
                                                     interface_version_id=self.versions[(iname, number)].id))
        self.db.add(r)
        self.db.flush()


# ---------------------------------------------------------------------------
# Tasarım ve tarihçe
# ---------------------------------------------------------------------------

def _build_v1(b: _Builder) -> None:
    b.enum("RobotMode", [("Idle", 0), ("Manual", 1), ("Autonomous", 2), ("Emergency", 3)])
    b.enum("CameraResolution", [("SD", 0), ("HD", 1), ("FullHD", 2)])
    # uint16 tabanlı, seyrek değerli enum
    b.enum("ErrorCode", [("Ok", 0), ("MotorFault", 101), ("LowBattery", 201),
                         ("EmergencyStop", 501), ("ObstacleAhead", 601)], base="uint16")
    b.struct("Pose", [("x", "double", "0.0"), ("y", "double", "0.0"), ("heading", "float", "0.0")])
    b.struct("Path", [("waypoints", "Pose", None, "list"), ("loop", "bool", "false")])
    b.struct("BatteryStatus", [("voltage", "float", "0.0"), ("percent", "uint8", "100"),
                               ("charging", "bool", "false")])
    b.struct("Telemetry", [("pose", "Pose", None), ("battery", "BatteryStatus", None),
                           ("mode", "RobotMode", "RobotMode::Manual"), ("timestamp_ms", "uint64", "0")])

    for n in COMPONENTS:
        c = Component(project_id=b.project.id, name=n)
        b.db.add(c)
        b.comps[n] = c
    b.db.flush()

    for iname, services in INITIAL.items():
        b.interface(iname)
        for sname, messages in services.items():
            for mname, direction, params in messages:
                b.message(iname, sname, mname, direction, params)
    b.save({"Control": "İlk versiyon", "Vision": "İlk versiyon", "VideoStream": "İlk versiyon"})
    b.release("1.0.0", "İlk sürüm", {"Control": 1, "Vision": 1, "VideoStream": 1})


def _step_v2(b: _Builder) -> None:
    """Ekleme: yeni enum değeri, struct, bitfield, servis ve mesajlar."""
    b.field("RobotMode", "Docking", int_value=4)
    b.struct("DiagnosticEntry", [("code", "ErrorCode", "ErrorCode::Ok"), ("severity", "uint8", "0"),
                                 ("message", "string", '""')])
    b.bitfield("HealthFlags", [("motors_on", 1), ("lidar_ok", 1), ("camera_ok", 1), ("gps_fix", 1),
                               ("reserved", 4)])
    b.message("Control", "Motion", "Dock", "A_TO_B", [("station_id", "uint8")])
    b.message("Control", "Status", "HealthReport", "B_TO_A", [("flags", "HealthFlags"), ("uptime_s", "uint32")])
    b.message("Control", "Diagnostics", "RequestDiagnostics", "A_TO_B")
    b.message("Control", "Diagnostics", "DiagnosticsReport", "B_TO_A", [("entries", "DiagnosticEntry", "list")])
    b.message("Vision", "Capture", "SetExposure", "A_TO_B", [("exposure_us", "uint32"), ("auto_exposure", "bool")])
    b.message("VideoStream", "Streaming", "SetBitrate", "A_TO_B", [("bitrate_kbps", "uint32")])
    b.save({
        "Control": "Yanaşma, sağlık bayrakları ve teşhis servisi",
        "Vision": "Pozlama ayarı",
        "VideoStream": "Bitrate ayarı",
    })
    b.release("1.1.0", "Yanaşma ve teşhis", {"Control": 2, "Vision": 2, "VideoStream": 2})


def _step_v3(b: _Builder) -> None:
    """Yeniden adlandırma, tip değişikliği ve ortak tip değişikliği."""
    dock = b.msg("Control", "Motion", "Dock")
    dock.name = "ReturnToDock"
    dock.parameters[0].type_name = "uint16"
    b.param(dock, "timeout_ms", "uint32")
    b.field("DiagnosticEntry", "timestamp_ms", "uint64", "0")

    exposure = b.msg("Vision", "Capture", "SetExposure")
    exposure.parameters[1].name = "auto_mode"
    b.message("Vision", "Capture", "SetRoi", "A_TO_B", [("roi", "uint16", "array", 4)])
    # Ortak tip: Vision ve VideoStream ikisi de CameraResolution kullanıyor
    b.field("CameraResolution", "UHD", int_value=3)
    b.save({
        "Control": "Dock → ReturnToDock, station_id uint16, zaman aşımı",
        "Vision": "auto_exposure → auto_mode, ROI mesajı, UHD çözünürlük",
        "VideoStream": "CameraResolution'a UHD eklendi (ortak tip)",
    })
    b.release("1.2.0-rc", "Kamera güncellemesi (yayın akışı henüz dahil değil)",
              {"Control": 3, "Vision": 2, "VideoStream": None})


def _step_v4(b: _Builder) -> None:
    """Silme, sıralama, varsayılan değer, dizi boyutu; Control'da numara atlanır."""
    b.delete_message("Control", "Diagnostics", "RequestDiagnostics")
    b.param(b.msg("Control", "Diagnostics", "DiagnosticsReport"), "robot_id", "uint32")
    motion = sorted(b.services[("Control", "Motion")].messages, key=lambda m: m.order)
    stop = next(m for m in motion if m.name == "Stop")  # acil durdurma en üste
    for i, m in enumerate([stop] + [m for m in motion if m is not stop]):
        m.order = i
    b.get_field("Pose", "heading").default_value = "-1.0"

    b.msg("Vision", "Capture", "SetRoi").parameters[0].array_size = 8
    b.message("Vision", "Capture", "FocusChanged", "B_TO_A", [("distance_m", "float")])
    b.save({"Control": "RequestDiagnostics kaldırıldı, Stop öne alındı, heading varsayılanı -1.0",
            "Vision": "ROI 8 elemanlı, odak bildirimi"},
           numbers={"Control": 5})
    b.release("2.0.0", "Güncel", {"Control": 5, "Vision": 4, "VideoStream": 3})


def _leave_draft(b: _Builder) -> None:
    """Kaydedilmemiş değişiklik: Control taslakta kalır."""
    b.message("Control", "Motion", "SetSpeedLimit", "A_TO_B", [("max_speed", "float")])
    b.msg("Control", "Diagnostics", "DiagnosticsReport").parameters[1].name = "source_id"
    b.db.flush()


# ---------------------------------------------------------------------------
# Test Tool senaryoları (saklama biçimi: TestToolRunnerPage.tsx → stepToJson)
# ---------------------------------------------------------------------------

Ids = Dict[str, Dict[str, Any]]


def _collect_ids(b: _Builder) -> Ids:
    b._sync()
    ids: Ids = {}
    for (iname, sname), svc in b.services.items():
        a, c = ENDPOINTS[iname]
        for m in svc.messages:
            sender, receiver = (a, c) if m.direction == MessageDirection.A_TO_B else (c, a)
            ids[f"{iname}/{sname}/{m.name}"] = {"id": m.id, "params": {p.name: p.id for p in m.parameters},
                                                "sender": sender, "receiver": receiver}
    return ids


def _prim(t: str, v: Any) -> Dict[str, Any]:
    return {"kind": "primitive", "typeName": t, "value": str(v)}


def _struct(t: str, fields: Sequence[Tuple[str, str, Dict[str, Any]]]) -> Dict[str, Any]:
    return {"kind": "struct", "typeName": t,
            "fields": [{"name": n, "typeName": ft, "node": node} for n, ft, node in fields]}


def _items(kind: str, t: str, items: List[Dict[str, Any]]) -> Dict[str, Any]:
    return {"kind": kind, "typeName": t, "items": items}


def _pose(x: float, y: float, h: float) -> Dict[str, Any]:
    return _struct("Pose", [("x", "double", _prim("double", x)), ("y", "double", _prim("double", y)),
                            ("heading", "float", _prim("float", h))])


def _path(poses: List[Dict[str, Any]], loop: bool = False) -> Dict[str, Any]:
    return _struct("Path", [("waypoints", "Pose", _items("list", "Pose", poses)),
                            ("loop", "bool", _prim("bool", str(loop).lower()))])


def _telemetry(p, voltage, percent, charging, mode, ts) -> Dict[str, Any]:
    battery = _struct("BatteryStatus", [("voltage", "float", _prim("float", voltage)),
                                        ("percent", "uint8", _prim("uint8", percent)),
                                        ("charging", "bool", _prim("bool", charging))])
    # İç içe enum'lar sayısal olmalı (ajan enum adlarını yalnızca üst seviye OUT'ta çözer)
    return _struct("Telemetry", [("pose", "Pose", p), ("battery", "BatteryStatus", battery),
                                 ("mode", "RobotMode", _prim("RobotMode", mode)),
                                 ("timestamp_ms", "uint64", _prim("uint64", ts))])


def _params(ids: Ids, key: str, params: Dict[str, Tuple]) -> List[Dict[str, Any]]:
    entry = ids[key]
    return [{"id": entry["params"][name], "name": name, "typeName": type_name,
             "collectionKind": coll[0] if coll else None, "node": node}
            for name, (type_name, node, *coll) in params.items()]


def _component_scenarios(ids: Ids) -> Dict[str, List[Dict[str, Any]]]:
    """bileşen -> senaryolar; adımlar o bileşenin gözünden (IN: ajan enjekte eder, OUT: ajan bekler)."""
    def step(key: str, direction: str, **params):
        _, sname, mname = key.split("/")
        e = ids[key]
        peer = e["sender"] if direction == "IN" else e["receiver"]
        return {"title": f"{sname}/{peer}/{mname}", "messageId": e["id"], "direction": direction,
                "params": _params(ids, key, params)}

    return {
        "Robot": [
            {"name": "1 - Ping / Pong", "steps": [
                step("Control/Status/Ping", "IN", seq=("uint32", _prim("uint32", 42))),
                step("Control/Status/Pong", "OUT", seq=("uint32", _prim("uint32", 42))),
            ]},
            {"name": "2 - Switch to autonomous and move to target", "steps": [
                # IN adımlarında enum değeri sayı olmalı
                step("Control/Motion/SetMode", "IN", mode=("RobotMode", _prim("RobotMode", 2))),
                step("Control/Motion/MoveTo", "IN",
                     target=("Pose", _pose(1.5, 2.5, 90)), speed=("float", _prim("float", 0.5))),
                step("Control/Motion/MoveCompleted", "OUT",
                     final_pose=("Pose", _pose(1.5, 2.5, 90)), success=("bool", _prim("bool", "true"))),
                step("Control/Status/TelemetryUpdate", "OUT",
                     telemetry=("Telemetry", _telemetry(_pose(1.5, 2.5, 90), 12.5, 87, "false", 2, 1000))),
            ]},
            {"name": "3 - Follow path (struct with list<Pose>)", "steps": [
                step("Control/Motion/FollowPath", "IN",
                     path=("Path", _path([_pose(0, 0, 0), _pose(2, 0, 0), _pose(2, 3, 90)]))),
                step("Control/Motion/MoveCompleted", "OUT",
                     final_pose=("Pose", _pose(2, 3, 90)), success=("bool", _prim("bool", "true"))),
            ]},
            {"name": "4 - Emergency stop and error report", "steps": [
                step("Control/Motion/Stop", "IN"),
                step("Control/Motion/MoveCompleted", "OUT",
                     final_pose=("Pose", _pose(0, 0, 0)), success=("bool", _prim("bool", "false"))),
                step("Control/Status/ErrorReport", "OUT",
                     code=("ErrorCode", _prim("ErrorCode", "EmergencyStop")),
                     description=("string", _prim("string", "Emergency stop"))),
            ]},
            {"name": "5 - Dock and health report (bitfield)", "steps": [
                step("Control/Motion/ReturnToDock", "IN",
                     station_id=("uint16", _prim("uint16", 3)), timeout_ms=("uint32", _prim("uint32", 30000))),
                # motors_on | lidar_ok | gps_fix = 0b1011
                step("Control/Status/HealthReport", "OUT",
                     flags=("HealthFlags", _prim("HealthFlags", 11)), uptime_s=("uint32", _prim("uint32", 120))),
            ]},
            {"name": "6 - Intentional FAIL (wrong Pong expected)", "steps": [
                step("Control/Status/Ping", "IN", seq=("uint32", _prim("uint32", 7))),
                step("Control/Status/Pong", "OUT", seq=("uint32", _prim("uint32", 8))),
            ]},
        ],
        "Camera": [
            {"name": "Snapshot round trip", "steps": [
                step("Vision/Capture/Configure", "IN",
                     resolution=("CameraResolution", _prim("CameraResolution", 2)), fps=("uint8", _prim("uint8", 30))),
                step("Vision/Capture/TakeSnapshot", "IN", request_id=("uint32", _prim("uint32", 1))),
                step("Vision/Capture/SnapshotReady", "OUT",
                     request_id=("uint32", _prim("uint32", 1)),
                     image=("uint8", _items("list", "uint8", [_prim("uint8", v) for v in (255, 216, 255, 224)]),
                            "list")),
            ]},
            {"name": "Region of interest (array<uint16, 8>)", "steps": [
                step("Vision/Capture/SetRoi", "IN",
                     roi=("uint16", _items("array", "uint16",
                                           [_prim("uint16", v) for v in (0, 0, 640, 0, 640, 480, 0, 480)]),
                          "array")),
                step("Vision/Capture/FocusChanged", "OUT", distance_m=("float", _prim("float", 2.5))),
            ]},
        ],
        "GroundStation": [
            {"name": "Ping the robot", "steps": [
                step("Control/Status/Ping", "OUT", seq=("uint32", _prim("uint32", 1))),
                step("Control/Status/Pong", "IN", seq=("uint32", _prim("uint32", 1))),
            ]},
        ],
    }


def _system_scenarios(ids: Ids) -> List[Tuple[Dict[str, Any], List[str]]]:
    """(senaryo, bağlı olduğu kartlar); adımlar Gönderen → Alıcı, yön messageId'den türetilir."""
    def step(key: str, **params):
        _, sname, mname = key.split("/")
        e = ids[key]
        return {"title": f"{sname}: {e['sender']} → {e['receiver']} · {mname}", "messageId": e["id"],
                "params": _params(ids, key, params)}

    boot = {"name": "Boot flow", "steps": [
        step("Control/Status/Ping", seq=("uint32", _prim("uint32", 1))),
        step("Control/Status/Pong", seq=("uint32", _prim("uint32", 1))),
        step("Control/Motion/SetMode", mode=("RobotMode", _prim("RobotMode", 2))),
        step("Vision/Capture/Configure",
             resolution=("CameraResolution", _prim("CameraResolution", 1)), fps=("uint8", _prim("uint8", 30))),
        step("VideoStream/Streaming/StartStream", resolution=("CameraResolution", _prim("CameraResolution", 1))),
        step("VideoStream/Streaming/StreamStatus",
             active=("bool", _prim("bool", "true")), bitrate_kbps=("uint32", _prim("uint32", 4000))),
    ]}
    obstacle = {"name": "Obstacle while moving", "steps": [
        step("Control/Motion/MoveTo", target=("Pose", _pose(4, 1, 0)), speed=("float", _prim("float", 1))),
        step("Vision/Capture/TakeSnapshot", request_id=("uint32", _prim("uint32", 1))),
        step("Vision/Capture/SnapshotReady", request_id=("uint32", _prim("uint32", 1)),
             image=("uint8", _items("list", "uint8", [_prim("uint8", v) for v in (255, 216)]), "list")),
        step("Vision/Capture/ObstacleDetected", distance_m=("float", _prim("float", 1.25)),
             bbox=("int16", _items("array", "int16", [_prim("int16", v) for v in (120, 80, 64, 48)]), "array")),
        step("Control/Status/ErrorReport", code=("ErrorCode", _prim("ErrorCode", 601)),
             description=("string", _prim("string", "Obstacle ahead"))),
    ]}
    video = {"name": "Video stream", "steps": [
        step("VideoStream/Streaming/StartStream", resolution=("CameraResolution", _prim("CameraResolution", 3))),
        step("VideoStream/Streaming/StreamStatus",
             active=("bool", _prim("bool", "true")), bitrate_kbps=("uint32", _prim("uint32", 8000))),
        step("VideoStream/Streaming/SetBitrate", bitrate_kbps=("uint32", _prim("uint32", 4000))),
        step("VideoStream/Streaming/StopStream"),
        step("VideoStream/Streaming/StreamStatus",
             active=("bool", _prim("bool", "false")), bitrate_kbps=("uint32", _prim("uint32", 0))),
    ]}
    # "Video stream" bilerek hiçbir karta bağlı değil: "Kütüphaneden ekle" denensin
    return [(boot, ["Robot", "GroundStation"]), (obstacle, ["Robot", "Camera"]), (video, [])]


def _add_scenarios(b: _Builder) -> None:
    ids = _collect_ids(b)
    order = {n: 0 for n in COMPONENTS}

    def attach(comp: str, scenario: TestScenario) -> None:
        b.db.add(ComponentScenarioEntry(component_id=b.comps[comp].id, scenario_id=scenario.id,
                                        order=order[comp]))
        order[comp] += 1

    for comp, scenarios in _component_scenarios(ids).items():
        for sc in scenarios:
            s = TestScenario(project_id=b.project.id, kind=ScenarioKind.COMPONENT, component_id=b.comps[comp].id,
                             name=sc["name"], steps=json.dumps(sc["steps"]))
            b.db.add(s)
            b.db.flush()
            attach(comp, s)
    for sc, cards in _system_scenarios(ids):
        s = TestScenario(project_id=b.project.id, kind=ScenarioKind.SYSTEM, name=sc["name"],
                         steps=json.dumps(sc["steps"]))
        b.db.add(s)
        b.db.flush()
        for comp in cards:
            attach(comp, s)


def create_sample_project(db: Session, user: User) -> Project:
    """Örnek projeyi `user` sahipliğinde kurar. Commit etmez; çağıran commit'ler."""
    project = Project(name=PROJECT_NAME, description=PROJECT_DESCRIPTION)
    db.add(project)
    db.flush()
    db.add(ProjectMembership(user_id=user.id, project_id=project.id, role=ProjectRole.OWNER))

    b = _Builder(db, project, user)
    _build_v1(b)
    _step_v2(b)
    _step_v3(b)
    _step_v4(b)
    _add_scenarios(b)  # en son kaydedilmiş haldeki ID'lerle
    _leave_draft(b)
    return project
