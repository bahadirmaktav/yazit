"""
Creates the "Autonomous Robot System" demo project through the backend API and
writes Test Tool scenarios that match the IDs of the freshly created messages.

Usage (backend must be running, user must exist):
    py demo/autonomous-robot/seed.py [--url http://127.0.0.1:8000] [--user demo] [--password demo123]

Outputs (next to this file, gitignored because IDs depend on the local DB):
    robot-scenarios.idltest.json   import into the Test Tool for the Robot component
    message-ids.json               read by mock_robot.py
"""
import argparse
import json
import pathlib
import urllib.error
import urllib.request

HERE = pathlib.Path(__file__).resolve().parent
PROJECT_NAME = "Autonomous Robot System"


class Api:
    def __init__(self, base: str):
        self.base = base.rstrip("/")
        self.token = None

    def call(self, method, path, body=None):
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(self.base + path, data=data, method=method)
        req.add_header("Content-Type", "application/json")
        if self.token:
            req.add_header("Authorization", f"Bearer {self.token}")
        try:
            with urllib.request.urlopen(req) as r:
                raw = r.read()
                return json.loads(raw) if raw else None
        except urllib.error.HTTPError as e:
            raise SystemExit(f"{method} {path} -> {e.code}: {e.read().decode(errors='replace')}")


# ---------------------------------------------------------------------------
# Project definition
# ---------------------------------------------------------------------------

ENUMS = {
    "RobotMode": ["Idle", "Manual", "Autonomous", "Emergency"],
    "CameraResolution": ["SD", "HD", "FullHD"],
}

# (field, type, default)
STRUCTS = {
    "Pose": [("x", "double", "0.0"), ("y", "double", "0.0"), ("heading", "float", "0.0")],
    "BatteryStatus": [("voltage", "float", "0.0"), ("percent", "uint8", "100"), ("charging", "bool", "false")],
    "Telemetry": [("pose", "Pose", None), ("battery", "BatteryStatus", None),
                  ("mode", "RobotMode", None), ("timestamp_ms", "uint64", "0")],
}

COMPONENTS = ["GroundStation", "Robot", "Camera"]

# interface -> (component_a, component_b, {service: [(message, direction, [(param, type[, kind[, size]])])]})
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


def create_project(api: Api):
    existing = [p for p in api.call("GET", "/projects/") if p["name"] == PROJECT_NAME]
    if existing:
        raise SystemExit(f"Project '{PROJECT_NAME}' already exists (id={existing[0]['id']}); delete it first.")

    project = api.call("POST", "/projects/", {
        "name": PROJECT_NAME,
        "description": "Messaging between a ground station, a robot and a camera module",
    })
    P = f"/projects/{project['id']}"

    for name, values in ENUMS.items():
        t = api.call("POST", f"{P}/types/", {"name": name, "kind": "ENUM", "base_type": "uint8"})
        for i, v in enumerate(values):
            api.call("POST", f"{P}/types/{t['id']}/fields", {"name": v, "int_value": i, "order": i})

    for name, fields in STRUCTS.items():
        t = api.call("POST", f"{P}/types/", {"name": name, "kind": "STRUCT"})
        for i, (fname, ftype, default) in enumerate(fields):
            api.call("POST", f"{P}/types/{t['id']}/fields",
                     {"name": fname, "type_name": ftype, "default_value": default, "order": i})

    comp = {n: api.call("POST", f"{P}/components/", {"name": n})["id"] for n in COMPONENTS}

    # ids["Control/Motion/MoveTo"] = {"id": 9, "params": {"target": 10, "speed": 11}}
    ids = {}
    for iname, (a, b, services) in INTERFACES.items():
        iface = api.call("POST", f"{P}/interfaces/",
                         {"name": iname, "component_a_id": comp[a], "component_b_id": comp[b]})
        IP = f"{P}/interfaces/{iface['id']}"
        for sname, messages in services.items():
            svc = api.call("POST", f"{IP}/services/", {"name": sname})
            SP = f"{IP}/services/{svc['id']}"
            for mname, direction, params in messages:
                msg = api.call("POST", f"{SP}/messages/", {"name": mname, "direction": direction})
                entry = {"id": msg["id"], "params": {}}
                for order, prm in enumerate(params):
                    body = {"name": prm[0], "type_name": prm[1], "order": order}
                    if len(prm) > 2:
                        body["collection_kind"] = prm[2]
                    if len(prm) > 3:
                        body["array_size"] = prm[3]
                    created = api.call("POST", f"{SP}/messages/{msg['id']}/parameters/", body)
                    entry["params"][prm[0]] = created["id"]
                ids[f"{iname}/{sname}/{mname}"] = entry
    return project, comp, ids


# ---------------------------------------------------------------------------
# Test Tool scenarios (perspective: Robot is the real component under test,
# the agent plays GroundStation). IN = agent injects, OUT = agent expects.
# ---------------------------------------------------------------------------

def prim(t, v):
    return {"kind": "primitive", "typeName": t, "value": str(v)}


def pose(x, y, h):
    return {"kind": "struct", "typeName": "Pose", "expanded": False, "fields": [
        {"name": "x", "typeName": "double", "node": prim("double", x)},
        {"name": "y", "typeName": "double", "node": prim("double", y)},
        {"name": "heading", "typeName": "float", "node": prim("float", h)},
    ]}


def telemetry(p, voltage, percent, charging, mode, ts):
    return {"kind": "struct", "typeName": "Telemetry", "expanded": False, "fields": [
        {"name": "pose", "typeName": "Pose", "node": p},
        {"name": "battery", "typeName": "BatteryStatus", "node": {
            "kind": "struct", "typeName": "BatteryStatus", "expanded": False, "fields": [
                {"name": "voltage", "typeName": "float", "node": prim("float", voltage)},
                {"name": "percent", "typeName": "uint8", "node": prim("uint8", percent)},
                {"name": "charging", "typeName": "bool", "node": prim("bool", charging)},
            ]}},
        # Nested enums must be numeric: the agent resolves enum names only for top-level OUT params.
        {"name": "mode", "typeName": "RobotMode", "node": prim("RobotMode", mode)},
        {"name": "timestamp_ms", "typeName": "uint64", "node": prim("uint64", ts)},
    ]}


def build_scenarios(ids, robot_id):
    def step(key, direction, **params):
        iname, sname, mname = key.split("/")
        entry = ids[key]
        out = []
        for name, (type_name, node, *coll) in params.items():
            out.append({"id": entry["params"][name], "name": name, "typeName": type_name,
                        "collectionKind": coll[0] if coll else None, "node": node})
        return {"title": f"{sname}/GroundStation/{mname}", "messageId": entry["id"],
                "direction": direction, "params": out}

    path = {"kind": "list", "typeName": "Pose", "expanded": False,
            "items": [pose(0, 0, 0), pose(2, 0, 0), pose(2, 3, 90)]}

    scenarios = [
        {"name": "1 - Ping / Pong", "steps": [
            step("Control/Status/Ping", "IN", seq=("uint32", prim("uint32", 42))),
            step("Control/Status/Pong", "OUT", seq=("uint32", prim("uint32", 42))),
        ]},
        {"name": "2 - Switch to autonomous and move to target", "steps": [
            # Enum value as number: names are encoded as 0 in IN steps (known agent limitation).
            step("Control/Motion/SetMode", "IN", mode=("RobotMode", prim("RobotMode", 2))),
            step("Control/Motion/MoveTo", "IN",
                 target=("Pose", pose(1.5, 2.5, 90)), speed=("float", prim("float", 0.5))),
            step("Control/Motion/MoveCompleted", "OUT",
                 final_pose=("Pose", pose(1.5, 2.5, 90)), success=("bool", prim("bool", "true"))),
            step("Control/Status/TelemetryUpdate", "OUT",
                 telemetry=("Telemetry", telemetry(pose(1.5, 2.5, 90), 12.5, 87, "false", 2, 1000))),
        ]},
        {"name": "3 - Follow path (list<Pose>)", "steps": [
            step("Control/Motion/FollowPath", "IN", waypoints=("Pose", path, "list")),
            step("Control/Motion/MoveCompleted", "OUT",
                 final_pose=("Pose", pose(2, 3, 90)), success=("bool", prim("bool", "true"))),
        ]},
        {"name": "4 - Emergency stop and error report", "steps": [
            step("Control/Motion/Stop", "IN"),
            step("Control/Motion/MoveCompleted", "OUT",
                 final_pose=("Pose", pose(0, 0, 0)), success=("bool", prim("bool", "false"))),
            step("Control/Status/ErrorReport", "OUT",
                 code=("uint16", prim("uint16", 501)), description=("string", prim("string", "Emergency stop"))),
        ]},
        {"name": "5 - Intentional FAIL (wrong Pong expected)", "steps": [
            step("Control/Status/Ping", "IN", seq=("uint32", prim("uint32", 7))),
            step("Control/Status/Pong", "OUT", seq=("uint32", prim("uint32", 8))),
        ]},
    ]
    return {
        "schemaVersion": "1.0",
        "kind": "idl-test-scenarios",
        "component": {"id": robot_id, "name": "Robot"},
        "exportedAt": "2026-11-26T12:00:00.000Z",
        "scenarios": scenarios,
    }


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--url", default="http://127.0.0.1:8000")
    ap.add_argument("--user", default="demo")
    ap.add_argument("--password", default="demo123")
    args = ap.parse_args()

    api = Api(args.url)
    api.token = api.call("POST", "/auth/login", {"username": args.user, "password": args.password})["access_token"]

    project, comp, ids = create_project(api)

    scenarios = build_scenarios(ids, comp["Robot"])
    (HERE / "robot-scenarios.idltest.json").write_text(
        json.dumps(scenarios, indent=2, ensure_ascii=False), encoding="utf-8")
    (HERE / "message-ids.json").write_text(
        json.dumps({k: v["id"] for k, v in ids.items()}, indent=2), encoding="utf-8")

    print(f"Created project '{PROJECT_NAME}' (id={project['id']})")
    print(f"Wrote {HERE / 'robot-scenarios.idltest.json'}")
    print(f"Wrote {HERE / 'message-ids.json'}")


if __name__ == "__main__":
    main()
