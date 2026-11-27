"""
Adds sample users and a version history to the "Autonomous Robot System" demo
project, so member roles, version history / compare, releases and draft
discard can be tried in the UI.

Usage (backend must be running, seed.py must have been run):
    py demo/autonomous-robot/seed_history.py [--url http://127.0.0.1:8000] [--password demo123]

What it does:
  * creates users (password = --password) via backend/scripts/create_user.py
  * adds them to the project with VIEWER / EDITOR / OWNER roles
  * evolves the interfaces in three steps and saves versions as different editors
    (Control v2, v3, v5 -- v4 is skipped on purpose; Vision v2-v4; VideoStream v2-v3,
    where v3 only comes from a shared type change)
  * creates releases 1.1.0, 1.2.0-rc (mixed / missing interface) and 2.0.0
  * leaves an unsaved draft on Control (try "Geri al")
  * creates a small second project owned by "ayse" where "demo" is a VIEWER

Changes only touch new messages / types or wire-compatible properties (message
order, new enum values, default values), so the Robot scenarios and
mock_robot.py keep working.
"""
import argparse
import os
import pathlib
import subprocess
import sys

from seed import PROJECT_NAME, Api

ROOT = pathlib.Path(__file__).resolve().parents[2]

# username -> role in the demo project (None = registered but not a member)
USERS = {
    "ayse": "EDITOR",
    "mehmet": "EDITOR",
    "elif": "OWNER",
    "zeynep": "VIEWER",
    "can": "VIEWER",
    "burak": None,
    "deniz": None,
    "selin": None,
    "emre": None,
    "okan": None,
}


class Project:
    """Name-based helpers over the project API."""

    def __init__(self, api: Api, pid: int):
        self.api, self.pid, self.P = api, pid, f"/projects/{pid}"

    def as_user(self, token):
        clone = Project(self.api.__class__(self.api.base), self.pid)
        clone.api.token = token
        return clone

    def call(self, method, path, body=None):
        return self.api.call(method, self.P + path, body)

    # --- lookups -----------------------------------------------------------
    def iface(self, name):
        return next(i for i in self.call("GET", "/interfaces/") if i["name"] == name)

    def svc_path(self, iname, sname, create=False):
        IP = f"/interfaces/{self.iface(iname)['id']}"
        svc = next((s for s in self.call("GET", f"{IP}/services/") if s["name"] == sname), None)
        if svc is None:
            if not create:
                raise SystemExit(f"service not found: {iname}/{sname}")
            svc = self.call("POST", f"{IP}/services/", {"name": sname})
        return f"{IP}/services/{svc['id']}"

    def msg(self, iname, sname, mname):
        SP = self.svc_path(iname, sname)
        m = next(m for m in self.call("GET", f"{SP}/messages/") if m["name"] == mname)
        return SP, m

    def type_(self, name):
        return next(t for t in self.call("GET", "/types/") if t["name"] == name)

    # --- edits -------------------------------------------------------------
    def add_message(self, iname, sname, mname, direction, params=()):
        SP = self.svc_path(iname, sname, create=True)
        m = self.call("POST", f"{SP}/messages/", {"name": mname, "direction": direction})
        for order, prm in enumerate(params):
            self.add_param(SP, m["id"], prm, order)
        return SP, m

    def add_param(self, SP, mid, prm, order):
        body = {"name": prm[0], "type_name": prm[1], "order": order}
        if len(prm) > 2:
            body["collection_kind"] = prm[2]
        if len(prm) > 3:
            body["array_size"] = prm[3]
        return self.call("POST", f"{SP}/messages/{mid}/parameters/", body)

    def param(self, SP, mid, pname):
        return next(p for p in self.call("GET", f"{SP}/messages/{mid}/parameters/") if p["name"] == pname)

    def add_field(self, tname, body):
        t = self.type_(tname)
        body = {"order": len(t["fields"]), **body}
        return self.call("POST", f"/types/{t['id']}/fields", body)

    def field(self, tname, fname):
        t = self.type_(tname)
        return t, next(f for f in t["fields"] if f["name"] == fname)

    def save_versions(self, notes: dict, numbers: dict | None = None):
        """notes: interface -> note. Every interface still in draft must be listed."""
        for i in self.call("GET", "/interfaces/"):
            if i["has_draft_changes"] and i["name"] not in notes:
                raise SystemExit(f"unexpected draft on {i['name']}")
        out = {}
        for iname, note in notes.items():
            body = {"note": note}
            if numbers and iname in numbers:
                body["number"] = numbers[iname]
            v = self.call("POST", f"/interfaces/{self.iface(iname)['id']}/versions/", body)
            out[iname] = v
            print(f"  {iname} v{v['number']} ({v['created_by']}): {note}")
        return out


def create_users(password, db_dir):
    env = {**os.environ, "PYTHONPATH": str(ROOT / "backend")}
    for name in USERS:
        # create_user ./idl.db'yi çalışma dizininde açar
        r = subprocess.run([sys.executable, "-m", "scripts.create_user", name, password],
                           cwd=db_dir, env=env, capture_output=True, text=True)
        if r.returncode != 0:
            raise SystemExit(r.stderr)
        print(" ", r.stdout.strip())


def login(base, user, password):
    api = Api(base)
    api.token = api.call("POST", "/auth/login", {"username": user, "password": password})["access_token"]
    return api


def add_members(owner: Project, ids: dict, wanted: dict):
    current = {m["username"] for m in owner.call("GET", "/members/")}
    for name, role in wanted.items():
        if role and name not in current:
            owner.call("POST", "/members/", {"user_id": ids[name], "role": role})
            print(f"  {name}: {role}")


def evolve(owner: Project, ayse: Project, mehmet: Project):
    # ── Adım 1: yanaşma + teşhis ─────────────────────────────────────────────
    print("Step 1 -> v2")
    owner.add_field("RobotMode", {"name": "Docking", "int_value": 4})
    t = owner.call("POST", "/types/", {"name": "DiagnosticEntry", "kind": "STRUCT"})
    for i, (n, ty, d) in enumerate([("code", "uint16", "0"), ("severity", "uint8", "0"), ("message", "string", '""')]):
        owner.call("POST", f"/types/{t['id']}/fields", {"name": n, "type_name": ty, "default_value": d, "order": i})
    owner.add_message("Control", "Motion", "Dock", "A_TO_B", [("station_id", "uint8")])
    owner.add_message("Control", "Diagnostics", "RequestDiagnostics", "A_TO_B")
    owner.add_message("Control", "Diagnostics", "DiagnosticsReport", "B_TO_A", [("entries", "DiagnosticEntry", "list")])
    owner.add_message("Vision", "Capture", "SetExposure", "A_TO_B",
                      [("exposure_us", "uint32"), ("auto_exposure", "bool")])
    owner.add_message("VideoStream", "Streaming", "SetBitrate", "A_TO_B", [("bitrate_kbps", "uint32")])
    ayse.save_versions({
        "Control": "Yanaşma istasyonu ve teşhis servisi",
        "Vision": "Pozlama ayarı",
        "VideoStream": "Bitrate ayarı",
    })

    # ── Adım 2: yeniden adlandırma, tip değişikliği, ortak tip ─────────────
    print("Step 2 -> v3")
    SP, dock = owner.msg("Control", "Motion", "Dock")
    owner.call("PATCH", f"{SP}/messages/{dock['id']}", {"name": "ReturnToDock"})
    p = owner.param(SP, dock["id"], "station_id")
    owner.call("PATCH", f"{SP}/messages/{dock['id']}/parameters/{p['id']}", {"type_name": "uint16"})
    owner.add_param(SP, dock["id"], ("timeout_ms", "uint32"), 1)
    owner.add_field("DiagnosticEntry", {"name": "timestamp_ms", "type_name": "uint64", "default_value": "0"})

    SP, exp = owner.msg("Vision", "Capture", "SetExposure")
    p = owner.param(SP, exp["id"], "auto_exposure")
    owner.call("PATCH", f"{SP}/messages/{exp['id']}/parameters/{p['id']}", {"name": "auto_mode"})
    owner.add_message("Vision", "Capture", "SetRoi", "A_TO_B", [("roi", "uint16", "array", 4)])
    # Ortak tip: Vision ve VideoStream ikisi de CameraResolution kullanıyor
    owner.add_field("CameraResolution", {"name": "UHD", "int_value": 3})
    mehmet.save_versions({
        "Control": "Dock → ReturnToDock, station_id uint16, zaman aşımı",
        "Vision": "auto_exposure → auto_mode, ROI mesajı, UHD çözünürlük",
        "VideoStream": "CameraResolution'a UHD eklendi (ortak tip)",
    })

    # ── Adım 3: silme, sıralama, varsayılan değer, numara atlama ────────────
    print("Step 3 -> Control v5 (v4 skipped), Vision v4")
    SP, req = owner.msg("Control", "Diagnostics", "RequestDiagnostics")
    owner.call("DELETE", f"{SP}/messages/{req['id']}")
    SP, rep = owner.msg("Control", "Diagnostics", "DiagnosticsReport")
    owner.add_param(SP, rep["id"], ("robot_id", "uint32"), 1)
    SP = owner.svc_path("Control", "Motion")
    msgs = owner.call("GET", f"{SP}/messages/")
    stop = next(m for m in msgs if m["name"] == "Stop")  # acil durdurma en üste
    owner.call("PUT", f"{SP}/messages/order", {"ids": [stop["id"]] + [m["id"] for m in msgs if m["id"] != stop["id"]]})
    t, f = owner.field("Pose", "heading")
    owner.call("PATCH", f"/types/{t['id']}/fields/{f['id']}", {"default_value": "-1.0"})

    SP, roi = owner.msg("Vision", "Capture", "SetRoi")
    p = owner.param(SP, roi["id"], "roi")
    owner.call("PATCH", f"{SP}/messages/{roi['id']}/parameters/{p['id']}", {"collection_kind": "array", "array_size": 8})
    owner.add_message("Vision", "Capture", "FocusChanged", "B_TO_A", [("distance_m", "float")])
    ayse.save_versions(
        {"Control": "RequestDiagnostics kaldırıldı, Stop öne alındı, heading varsayılanı -1.0",
         "Vision": "ROI 8 elemanlı, odak bildirimi"},
        numbers={"Control": 5},
    )


def create_releases(owner: Project):
    print("Releases")
    ifaces = {i["name"]: i["id"] for i in owner.call("GET", "/interfaces/")}
    versions = {n: {v["number"]: v["id"] for v in owner.call("GET", f"/interfaces/{i}/versions/")}
                for n, i in ifaces.items()}
    existing = {r["name"] for r in owner.call("GET", "/releases/")}
    plan = {
        "1.1.0": ("Yanaşma ve teşhis", {"Control": 2, "Vision": 2, "VideoStream": 2}),
        "1.2.0-rc": ("Kamera güncellemesi (yayın akışı henüz dahil değil)", {"Control": 3, "Vision": 2, "VideoStream": None}),
        "2.0.0": ("Güncel", {"Control": 5, "Vision": 4, "VideoStream": 3}),
    }
    for name, (note, picks) in plan.items():
        if name in existing:
            continue
        r = owner.call("POST", "/releases/", {"name": name, "note": note})
        owner.call("PUT", f"/releases/{r['id']}/entries", {"entries": [
            {"interface_id": ifaces[i], "interface_version_id": versions[i][n] if n else None}
            for i, n in picks.items()
        ]})
        print(f"  {name}: {picks}")


def leave_draft(owner: Project):
    print("Draft on Control (unsaved)")
    owner.add_message("Control", "Motion", "SetSpeedLimit", "A_TO_B", [("max_speed", "float")])
    SP, rep = owner.msg("Control", "Diagnostics", "DiagnosticsReport")
    p = owner.param(SP, rep["id"], "robot_id")
    owner.call("PATCH", f"{SP}/messages/{rep['id']}/parameters/{p['id']}", {"name": "source_id"})


def create_second_project(base, password, ids):
    """Sahibi ayse olan küçük bir proje; demo burada okuyucu."""
    api = login(base, "ayse", password)
    name = "Warehouse Conveyor"
    if any(p["name"] == name for p in api.call("GET", "/projects/")):
        print(f"Project '{name}' already exists, skipped")
        return
    print(f"Project '{name}' (owner ayse, demo = VIEWER)")
    proj = api.call("POST", "/projects/", {
        "name": name,
        "description": "Konveyör kontrolcüsü ve barkod okuyucu arasındaki haberleşme",
        "members": [{"user_id": ids["demo"], "role": "VIEWER"},
                    {"user_id": ids["mehmet"], "role": "EDITOR"},
                    {"user_id": ids["can"], "role": "VIEWER"}],
    })
    p = Project(api, proj["id"])
    comp = {n: p.call("POST", "/components/", {"name": n})["id"] for n in ["Conveyor", "Scanner"]}
    p.call("POST", "/interfaces/", {"name": "Scan", "component_a_id": comp["Conveyor"],
                                        "component_b_id": comp["Scanner"]})
    p.add_message("Scan", "Barcode", "StartScan", "A_TO_B", [("lane", "uint8")])
    p.add_message("Scan", "Barcode", "BarcodeRead", "B_TO_A", [("lane", "uint8"), ("code", "string")])
    p.save_versions({"Scan": "İlk sürüm"})
    p.add_message("Scan", "Barcode", "ScanFailed", "B_TO_A", [("lane", "uint8"), ("reason", "string")])
    p.save_versions({"Scan": "Okuma hatası bildirimi"})


def main():
    sys.stdout.reconfigure(encoding="utf-8")  # Windows konsolunda Türkçe notlar
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--url", default="http://127.0.0.1:8000")
    ap.add_argument("--user", default="demo", help="owner of the demo project")
    ap.add_argument("--password", default="demo123", help="owner password, also used for the new users")
    ap.add_argument("--db-dir", default=str(ROOT / "backend"),
                    help="directory holding the backend's idl.db (where users are created)")
    args = ap.parse_args()

    print("Users")
    create_users(args.password, args.db_dir)

    api = login(args.url, args.user, args.password)
    project = next((p for p in api.call("GET", "/projects/") if p["name"] == PROJECT_NAME), None)
    if project is None:
        raise SystemExit(f"Project '{PROJECT_NAME}' not found; run seed.py first.")
    owner = Project(api, project["id"])

    ids = {u["username"]: u["id"] for u in api.call("GET", "/users/?limit=50")}
    print("Members")
    add_members(owner, ids, USERS)

    control = owner.iface("Control")
    if control["latest_version"] and control["latest_version"] > 1:
        print("Version history already exists, skipping interface changes")
    else:
        if any(i["has_draft_changes"] for i in owner.call("GET", "/interfaces/")):
            raise SystemExit("Interfaces have unsaved changes; save or discard them first.")
        ayse = owner.as_user(login(args.url, "ayse", args.password).token)
        mehmet = owner.as_user(login(args.url, "mehmet", args.password).token)
        evolve(owner, ayse, mehmet)
        create_releases(owner)
        leave_draft(owner)

    create_second_project(args.url, args.password, ids)
    print("Done.")


if __name__ == "__main__":
    main()
