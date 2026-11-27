"""
Writes Test Tool scenarios for the existing "Autonomous Robot System" demo
project straight into the database (through the backend API):

- Scenario library / Robot: the five Robot component scenarios (also in
  robot-scenarios.idltest.json), added to the Robot card.
- Scenario library / System: three system scenarios that span every component.
  "Boot flow" and "Obstacle while moving" are added to the Robot card; the
  "Video stream" one only touches GroundStation <-> Camera and is left in the
  library so you can try "Add from library" and the skipped-step view.

Message and parameter IDs are read from the project, so it works with any DB.

Usage (backend must be running, project created by seed.py):
    py demo/autonomous-robot/seed_scenarios.py [--reset] [--url ...] [--user demo] [--password demo123]

--reset deletes the project's existing scenarios first; without it the script
refuses to run when the project already has scenarios.
"""
import argparse

from seed import PROJECT_NAME, Api, build_scenarios, pose, prim


def load_ids(api: Api, P: str):
    """ids["Control/Motion/MoveTo"] = {"id": 9, "params": {"target": 10, ...}} (same shape as seed.py)."""
    ids = {}
    for iface in api.call("GET", f"{P}/interfaces/"):
        IP = f"{P}/interfaces/{iface['id']}"
        for svc in api.call("GET", f"{IP}/services/"):
            SP = f"{IP}/services/{svc['id']}"
            for msg in api.call("GET", f"{SP}/messages/"):
                params = api.call("GET", f"{SP}/messages/{msg['id']}/parameters/")
                ids[f"{iface['name']}/{svc['name']}/{msg['name']}"] = {
                    "id": msg["id"], "params": {p["name"]: p["id"] for p in params}}
    return ids


# Sender -> receiver for each interface, by message direction
ENDPOINTS = {
    "Control": ("GroundStation", "Robot"),
    "Vision": ("Robot", "Camera"),
    "VideoStream": ("GroundStation", "Camera"),
}
DIRECTIONS = {
    "Control/Motion/MoveCompleted": "B_TO_A", "Control/Status/TelemetryUpdate": "B_TO_A",
    "Control/Status/ErrorReport": "B_TO_A", "Control/Status/Pong": "B_TO_A",
    "Vision/Capture/SnapshotReady": "B_TO_A", "Vision/Capture/ObstacleDetected": "B_TO_A",
    "VideoStream/Streaming/StreamStatus": "B_TO_A",
}


def build_system_scenarios(ids):
    def step(key, **params):
        iname, sname, mname = key.split("/")
        a, b = ENDPOINTS[iname]
        sender, receiver = (b, a) if DIRECTIONS.get(key) == "B_TO_A" else (a, b)
        entry = ids[key]
        out = [{"id": entry["params"][name], "name": name, "typeName": type_name,
                "collectionKind": coll[0] if coll else None, "node": node}
               for name, (type_name, node, *coll) in params.items()]
        # Same label as the UI; system steps store no direction (derived from messageId)
        return {"title": f"{sname}: {sender} → {receiver} · {mname}", "messageId": entry["id"], "params": out}

    def u8_list(values):
        return {"kind": "list", "typeName": "uint8", "expanded": False, "items": [prim("uint8", v) for v in values]}

    def i16_array(values):
        return {"kind": "array", "typeName": "int16", "expanded": False, "items": [prim("int16", v) for v in values]}

    return [
        {"name": "Boot flow", "steps": [
            step("Control/Status/Ping", seq=("uint32", prim("uint32", 1))),
            step("Control/Status/Pong", seq=("uint32", prim("uint32", 1))),
            # Enum values are numeric (2 = Autonomous, 1 = HD): see the agent's enum limitation
            step("Control/Motion/SetMode", mode=("RobotMode", prim("RobotMode", 2))),
            step("Vision/Capture/Configure",
                 resolution=("CameraResolution", prim("CameraResolution", 1)), fps=("uint8", prim("uint8", 30))),
            step("VideoStream/Streaming/StartStream", resolution=("CameraResolution", prim("CameraResolution", 1))),
            step("VideoStream/Streaming/StreamStatus",
                 active=("bool", prim("bool", "true")), bitrate_kbps=("uint32", prim("uint32", 4000))),
        ]},
        {"name": "Obstacle while moving", "steps": [
            step("Control/Motion/MoveTo", target=("Pose", pose(4, 1, 0)), speed=("float", prim("float", 1))),
            step("Vision/Capture/TakeSnapshot", request_id=("uint32", prim("uint32", 1))),
            step("Vision/Capture/SnapshotReady",
                 request_id=("uint32", prim("uint32", 1)), image=("uint8", u8_list([255, 216, 255, 224]), "list")),
            step("Vision/Capture/ObstacleDetected",
                 distance_m=("float", prim("float", 1.25)), bbox=("int16", i16_array([120, 80, 64, 48]), "array")),
            step("Control/Status/ErrorReport",
                 code=("uint16", prim("uint16", 601)), description=("string", prim("string", "Obstacle ahead"))),
        ]},
        {"name": "Video stream", "steps": [
            step("VideoStream/Streaming/StartStream", resolution=("CameraResolution", prim("CameraResolution", 2))),
            step("VideoStream/Streaming/StreamStatus",
                 active=("bool", prim("bool", "true")), bitrate_kbps=("uint32", prim("uint32", 8000))),
            step("VideoStream/Streaming/StopStream"),
            step("VideoStream/Streaming/StreamStatus",
                 active=("bool", prim("bool", "false")), bitrate_kbps=("uint32", prim("uint32", 0))),
        ]},
    ]


def seed_scenarios(api: Api, project_id: int, reset: bool = False):
    P = f"/projects/{project_id}"
    existing = api.call("GET", f"{P}/scenarios/")
    if existing:
        if not reset:
            raise SystemExit(f"Project already has {len(existing)} scenarios; pass --reset to replace them.")
        for sc in existing:
            api.call("DELETE", f"{P}/scenarios/{sc['id']}")

    comps = {c["name"]: c["id"] for c in api.call("GET", f"{P}/components/")}
    ids = load_ids(api, P)

    robot = comps["Robot"]
    for sc in build_scenarios(ids, robot)["scenarios"]:
        # COMPONENT scenarios land on their owner's card automatically
        api.call("POST", f"{P}/scenarios/",
                 {"kind": "COMPONENT", "component_id": robot, "name": sc["name"], "steps": sc["steps"]})

    on_robot_card = {"Boot flow", "Obstacle while moving"}
    for sc in build_system_scenarios(ids):
        created = api.call("POST", f"{P}/scenarios/", {"kind": "SYSTEM", "name": sc["name"], "steps": sc["steps"]})
        if sc["name"] in on_robot_card:
            api.call("POST", f"{P}/components/{robot}/scenario-entries/", {"scenario_id": created["id"]})


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--url", default="http://127.0.0.1:8000")
    ap.add_argument("--user", default="demo")
    ap.add_argument("--password", default="demo123")
    ap.add_argument("--reset", action="store_true", help="delete the project's existing scenarios first")
    args = ap.parse_args()

    api = Api(args.url)
    api.token = api.call("POST", "/auth/login", {"username": args.user, "password": args.password})["access_token"]
    project = next((p for p in api.call("GET", "/projects/") if p["name"] == PROJECT_NAME), None)
    if project is None:
        raise SystemExit(f"Project '{PROJECT_NAME}' not found; run seed.py first.")

    seed_scenarios(api, project["id"], reset=args.reset)
    print(f"Added 5 Robot scenarios and 3 system scenarios to '{PROJECT_NAME}' (id={project['id']})")


if __name__ == "__main__":
    main()
