"""Yeni kayıt olan kullanıcıya verilen örnek proje: "Autonomous Robot System".

`demo/autonomous-robot/seed.py` + `seed_scenarios.py` ile aynı tasarım, ama API yerine doğrudan ORM ile
kurulur: tipler, bileşenler, arayüzler, Test Tool senaryoları, her arayüzün v1'i ve "1.0.0" sürümü.
Mesaj ID'leri global sayaçtan gelir; senaryolar bu yeni ID'lerle yazılır.
"""
from __future__ import annotations

import json
from typing import Any, Dict, List, Tuple

from sqlalchemy.orm import Session

from app.models.models import (
    Component, ComponentScenarioEntry, CustomType, CustomTypeKind, Interface, InterfaceVersion, Message,
    MessageDirection, Parameter, Project, ProjectMembership, ProjectRelease, ProjectReleaseEntry, ProjectRole,
    ScenarioKind, Service, TestScenario, TypeField, User,
)
from app.versioning.contract import build_contract, canonical_json, contract_hash

PROJECT_NAME = "Autonomous Robot System"
PROJECT_DESCRIPTION = "Örnek proje: yer istasyonu, robot ve kamera modülü arasındaki haberleşme"

ENUMS = {
    "RobotMode": ["Idle", "Manual", "Autonomous", "Emergency"],
    "CameraResolution": ["SD", "HD", "FullHD"],
}

# (alan, tip, varsayılan)
STRUCTS = {
    "Pose": [("x", "double", "0.0"), ("y", "double", "0.0"), ("heading", "float", "0.0")],
    "BatteryStatus": [("voltage", "float", "0.0"), ("percent", "uint8", "100"), ("charging", "bool", "false")],
    "Telemetry": [("pose", "Pose", None), ("battery", "BatteryStatus", None),
                  ("mode", "RobotMode", None), ("timestamp_ms", "uint64", "0")],
}

COMPONENTS = ["GroundStation", "Robot", "Camera"]

# arayüz -> (component_a, component_b, {servis: [(mesaj, yön, [(parametre, tip[, koleksiyon[, boyut]])])]})
INTERFACES = {
    "Control": ("GroundStation", "Robot", {
        "Motion": [
            ("MoveTo", "A_TO_B", [("target", "Pose"), ("speed", "float")]),
            ("Stop", "A_TO_B", []),
            ("SetMode", "A_TO_B", [("mode", "RobotMode")]),
            ("FollowPath", "A_TO_B", [("waypoints", "Pose", "list")]),
            ("MoveCompleted", "B_TO_A", [("final_pose", "Pose"), ("success", "bool")]),
        ],
        "Status": [
            ("TelemetryUpdate", "B_TO_A", [("telemetry", "Telemetry")]),
            ("ErrorReport", "B_TO_A", [("code", "uint16"), ("description", "string")]),
            ("Ping", "A_TO_B", [("seq", "uint32")]),
            ("Pong", "B_TO_A", [("seq", "uint32")]),
        ],
    }),
    "Vision": ("Robot", "Camera", {
        "Capture": [
            ("Configure", "A_TO_B", [("resolution", "CameraResolution"), ("fps", "uint8")]),
            ("TakeSnapshot", "A_TO_B", [("request_id", "uint32")]),
            ("SnapshotReady", "B_TO_A", [("request_id", "uint32"), ("image", "uint8", "list")]),
            ("ObstacleDetected", "B_TO_A", [("distance_m", "float"), ("bbox", "int16", "array", 4)]),
        ],
    }),
    "VideoStream": ("GroundStation", "Camera", {
        "Streaming": [
            ("StartStream", "A_TO_B", [("resolution", "CameraResolution")]),
            ("StopStream", "A_TO_B", []),
            ("StreamStatus", "B_TO_A", [("active", "bool"), ("bitrate_kbps", "uint32")]),
        ],
    }),
}

# ids["Control/Motion/MoveTo"] = {"id": mesaj ID, "params": {"target": parametre ID, ...},
#                                 "sender": ad, "receiver": ad}
Ids = Dict[str, Dict[str, Any]]


# ---------------------------------------------------------------------------
# Senaryo değerleri (Test Tool saklama biçimi)
# ---------------------------------------------------------------------------

def _prim(t: str, v: Any) -> Dict[str, Any]:
    return {"kind": "primitive", "typeName": t, "value": str(v)}


def _pose(x: float, y: float, h: float) -> Dict[str, Any]:
    return {"kind": "struct", "typeName": "Pose", "fields": [
        {"name": "x", "typeName": "double", "node": _prim("double", x)},
        {"name": "y", "typeName": "double", "node": _prim("double", y)},
        {"name": "heading", "typeName": "float", "node": _prim("float", h)},
    ]}


def _telemetry(p, voltage, percent, charging, mode, ts) -> Dict[str, Any]:
    return {"kind": "struct", "typeName": "Telemetry", "fields": [
        {"name": "pose", "typeName": "Pose", "node": p},
        {"name": "battery", "typeName": "BatteryStatus", "node": {
            "kind": "struct", "typeName": "BatteryStatus", "fields": [
                {"name": "voltage", "typeName": "float", "node": _prim("float", voltage)},
                {"name": "percent", "typeName": "uint8", "node": _prim("uint8", percent)},
                {"name": "charging", "typeName": "bool", "node": _prim("bool", charging)},
            ]}},
        # İç içe enum'lar sayısal olmalı (ajan enum adlarını yalnızca üst seviye OUT'ta çözer)
        {"name": "mode", "typeName": "RobotMode", "node": _prim("RobotMode", mode)},
        {"name": "timestamp_ms", "typeName": "uint64", "node": _prim("uint64", ts)},
    ]}


def _list(type_name: str, items: List[Dict[str, Any]], kind: str = "list") -> Dict[str, Any]:
    return {"kind": kind, "typeName": type_name, "items": items}


def _params(ids: Ids, key: str, params: Dict[str, Tuple]) -> List[Dict[str, Any]]:
    entry = ids[key]
    return [{"id": entry["params"][name], "name": name, "typeName": type_name,
             "collectionKind": coll[0] if coll else None, "node": node}
            for name, (type_name, node, *coll) in params.items()]


def _robot_scenarios(ids: Ids) -> List[Dict[str, Any]]:
    """Robot bileşen senaryoları: Robot gerçek bileşen, ajan GroundStation'ı oynar."""
    def step(key: str, direction: str, **params):
        _, sname, mname = key.split("/")
        return {"title": f"{sname}/GroundStation/{mname}", "messageId": ids[key]["id"],
                "direction": direction, "params": _params(ids, key, params)}

    path = _list("Pose", [_pose(0, 0, 0), _pose(2, 0, 0), _pose(2, 3, 90)])
    return [
        {"name": "1 - Ping / Pong", "steps": [
            step("Control/Status/Ping", "IN", seq=("uint32", _prim("uint32", 42))),
            step("Control/Status/Pong", "OUT", seq=("uint32", _prim("uint32", 42))),
        ]},
        {"name": "2 - Switch to autonomous and move to target", "steps": [
            step("Control/Motion/SetMode", "IN", mode=("RobotMode", _prim("RobotMode", 2))),
            step("Control/Motion/MoveTo", "IN",
                 target=("Pose", _pose(1.5, 2.5, 90)), speed=("float", _prim("float", 0.5))),
            step("Control/Motion/MoveCompleted", "OUT",
                 final_pose=("Pose", _pose(1.5, 2.5, 90)), success=("bool", _prim("bool", "true"))),
            step("Control/Status/TelemetryUpdate", "OUT",
                 telemetry=("Telemetry", _telemetry(_pose(1.5, 2.5, 90), 12.5, 87, "false", 2, 1000))),
        ]},
        {"name": "3 - Follow path (list<Pose>)", "steps": [
            step("Control/Motion/FollowPath", "IN", waypoints=("Pose", path, "list")),
            step("Control/Motion/MoveCompleted", "OUT",
                 final_pose=("Pose", _pose(2, 3, 90)), success=("bool", _prim("bool", "true"))),
        ]},
        {"name": "4 - Emergency stop and error report", "steps": [
            step("Control/Motion/Stop", "IN"),
            step("Control/Motion/MoveCompleted", "OUT",
                 final_pose=("Pose", _pose(0, 0, 0)), success=("bool", _prim("bool", "false"))),
            step("Control/Status/ErrorReport", "OUT",
                 code=("uint16", _prim("uint16", 501)), description=("string", _prim("string", "Emergency stop"))),
        ]},
    ]


def _system_scenarios(ids: Ids) -> List[Dict[str, Any]]:
    """Sistem senaryoları: adımlar Gönderen → Alıcı (yön messageId'den türetilir)."""
    def step(key: str, **params):
        _, sname, mname = key.split("/")
        e = ids[key]
        return {"title": f"{sname}: {e['sender']} → {e['receiver']} · {mname}", "messageId": e["id"],
                "params": _params(ids, key, params)}

    u8 = lambda vs: _list("uint8", [_prim("uint8", v) for v in vs])  # noqa: E731
    i16 = lambda vs: _list("int16", [_prim("int16", v) for v in vs], "array")  # noqa: E731
    return [
        {"name": "Boot flow", "steps": [
            step("Control/Status/Ping", seq=("uint32", _prim("uint32", 1))),
            step("Control/Status/Pong", seq=("uint32", _prim("uint32", 1))),
            step("Control/Motion/SetMode", mode=("RobotMode", _prim("RobotMode", 2))),
            step("Vision/Capture/Configure",
                 resolution=("CameraResolution", _prim("CameraResolution", 1)), fps=("uint8", _prim("uint8", 30))),
            step("VideoStream/Streaming/StartStream", resolution=("CameraResolution", _prim("CameraResolution", 1))),
            step("VideoStream/Streaming/StreamStatus",
                 active=("bool", _prim("bool", "true")), bitrate_kbps=("uint32", _prim("uint32", 4000))),
        ]},
        {"name": "Obstacle while moving", "steps": [
            step("Control/Motion/MoveTo", target=("Pose", _pose(4, 1, 0)), speed=("float", _prim("float", 1))),
            step("Vision/Capture/TakeSnapshot", request_id=("uint32", _prim("uint32", 1))),
            step("Vision/Capture/SnapshotReady",
                 request_id=("uint32", _prim("uint32", 1)), image=("uint8", u8([255, 216, 255, 224]), "list")),
            step("Vision/Capture/ObstacleDetected",
                 distance_m=("float", _prim("float", 1.25)), bbox=("int16", i16([120, 80, 64, 48]), "array")),
            step("Control/Status/ErrorReport",
                 code=("uint16", _prim("uint16", 601)), description=("string", _prim("string", "Obstacle ahead"))),
        ]},
    ]


# ---------------------------------------------------------------------------
# Kurulum
# ---------------------------------------------------------------------------

def create_sample_project(db: Session, user: User) -> Project:
    """Örnek projeyi `user` sahipliğinde kurar. Commit etmez; çağıran tek transaction'da commit'ler."""
    project = Project(name=PROJECT_NAME, description=PROJECT_DESCRIPTION)
    db.add(project)
    db.flush()
    db.add(ProjectMembership(user_id=user.id, project_id=project.id, role=ProjectRole.OWNER))

    for name, values in ENUMS.items():
        t = CustomType(project_id=project.id, name=name, kind=CustomTypeKind.ENUM, base_type="uint8")
        t.fields = [TypeField(name=v, int_value=i, order=i) for i, v in enumerate(values)]
        db.add(t)
    for name, fields in STRUCTS.items():
        t = CustomType(project_id=project.id, name=name, kind=CustomTypeKind.STRUCT)
        t.fields = [TypeField(name=f, type_name=ft, default_value=d, order=i)
                    for i, (f, ft, d) in enumerate(fields)]
        db.add(t)

    comps = {n: Component(project_id=project.id, name=n) for n in COMPONENTS}
    db.add_all(comps.values())
    db.flush()

    ifaces: List[Interface] = []
    msgs: Dict[str, Message] = {}
    for iname, (a, b, services) in INTERFACES.items():
        iface = Interface(project_id=project.id, name=iname,
                          component_a_id=comps[a].id, component_b_id=comps[b].id)
        for sname, messages in services.items():
            svc = Service(name=sname)
            for order, (mname, direction, params) in enumerate(messages):
                msg = Message(name=mname, direction=MessageDirection(direction), order=order)
                msg.parameters = [
                    Parameter(name=p[0], type_name=p[1], order=i,
                              collection_kind=p[2] if len(p) > 2 else None,
                              array_size=p[3] if len(p) > 3 else None)
                    for i, p in enumerate(params)
                ]
                svc.messages.append(msg)
                msgs[f"{iname}/{sname}/{mname}"] = msg
            iface.services.append(svc)
        db.add(iface)
        ifaces.append(iface)
    db.flush()

    ids: Ids = {}
    for key, msg in msgs.items():
        a, b, _ = INTERFACES[key.split("/")[0]]
        sender, receiver = (a, b) if msg.direction == MessageDirection.A_TO_B else (b, a)
        ids[key] = {"id": msg.id, "params": {p.name: p.id for p in msg.parameters},
                    "sender": sender, "receiver": receiver}

    robot = comps["Robot"]
    order = 0
    for sc in _robot_scenarios(ids):
        s = TestScenario(project_id=project.id, kind=ScenarioKind.COMPONENT, component_id=robot.id,
                         name=sc["name"], steps=json.dumps(sc["steps"]))
        db.add(s)
        db.flush()
        db.add(ComponentScenarioEntry(component_id=robot.id, scenario_id=s.id, order=order))
        order += 1
    for sc in _system_scenarios(ids):
        s = TestScenario(project_id=project.id, kind=ScenarioKind.SYSTEM, name=sc["name"],
                         steps=json.dumps(sc["steps"]))
        db.add(s)
        db.flush()
        db.add(ComponentScenarioEntry(component_id=robot.id, scenario_id=s.id, order=order))
        order += 1

    # Her arayüzün v1'i ve hepsini içeren "1.0.0" sürümü: rozetler temiz başlasın
    db.flush()
    custom_types = db.query(CustomType).filter(CustomType.project_id == project.id).all()
    release = ProjectRelease(project_id=project.id, name="1.0.0", note="Örnek projenin ilk sürümü")
    db.add(release)
    for iface in ifaces:
        db.refresh(iface)
        contract = build_contract(iface, custom_types)
        v = InterfaceVersion(interface_id=iface.id, number=1, contract=canonical_json(contract),
                             contract_hash=contract_hash(contract), note="İlk versiyon", created_by_id=user.id)
        db.add(v)
        db.flush()
        release.entries.append(ProjectReleaseEntry(interface_id=iface.id, interface_version_id=v.id))
    return project
