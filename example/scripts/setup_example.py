"""
Örnek RobotControl projesini veritabanına kurar.

Kullanım:
    python setup_example.py [--url http://localhost:8000] [--user admin] [--pass admin]

Yapılanlar:
  1. Mevcut RobotControl projesi silinir.
  2. Proje, bileşenler, arayüz, servis yeniden oluşturulur.
  3. Custom tipler (enum/struct) eklenir.
  4. Mesajlar ve parametreler (skalar + koleksiyon tipleri) eklenir.
  5. Her bileşen için ZIP üretilip example/ altına çıkarılır.
     (CMakeLists.txt, example.cpp ve main_*.cpp korunur.)

Gereksinimler:
    pip install requests
"""

import argparse
import io
import os
import zipfile

import requests

# ---------------------------------------------------------------------------

SKIP_FILES = {"CMakeLists.txt", "example.cpp"}
EXAMPLE_DIR = os.path.join(os.path.dirname(__file__), "..")


def main():
    parser = argparse.ArgumentParser(description="IDL RobotControl example setup")
    parser.add_argument("--url",  default="http://localhost:8000", help="Backend URL")
    parser.add_argument("--user", default="admin")
    parser.add_argument("--pass", dest="password", default="admin")
    args = parser.parse_args()

    base = args.url
    session = requests.Session()

    # --- Login ---
    r = session.post(f"{base}/auth/login", json={"username": args.user, "password": args.password})
    r.raise_for_status()
    token = r.json()["access_token"]
    session.headers["Authorization"] = f"Bearer {token}"

    # --- Mevcut RobotControl projesini sil ---
    projects = session.get(f"{base}/projects/").json()
    for p in projects:
        if p["name"] == "RobotControl":
            session.delete(f"{base}/projects/{p['id']}").raise_for_status()
            print(f"Eski RobotControl projesi silindi (id={p['id']})")

    # --- Proje ---
    proj = session.post(f"{base}/projects/", json={
        "name": "RobotControl",
        "description": "Controller-Robot haberleşme örneği",
    }).json()
    pid = proj["id"]
    print(f"Proje oluşturuldu: id={pid}")

    # --- Bileşenler ---
    ctrl = session.post(f"{base}/projects/{pid}/components/", json={"name": "Controller"}).json()
    robot = session.post(f"{base}/projects/{pid}/components/", json={"name": "Robot"}).json()

    # --- Arayüz ---
    iface = session.post(f"{base}/projects/{pid}/interfaces/", json={
        "name": "Motion",
        "component_a_id": ctrl["id"],
        "component_b_id": robot["id"],
    }).json()
    iid = iface["id"]

    # --- Servis ---
    svc = session.post(f"{base}/projects/{pid}/interfaces/{iid}/services/", json={"name": "Motion"}).json()
    sid = svc["id"]

    def msg(name, direction, params):
        m = session.post(
            f"{base}/projects/{pid}/interfaces/{iid}/services/{sid}/messages/",
            json={"name": name, "direction": direction},
        ).json()
        mid = m["id"]
        for i, p in enumerate(params):
            body = {"name": p["name"], "type_name": p["type"], "order": i}
            if "collection_kind" in p:
                body["collection_kind"] = p["collection_kind"]
            if "array_size" in p:
                body["array_size"] = p["array_size"]
            session.post(
                f"{base}/projects/{pid}/interfaces/{iid}/services/{sid}/messages/{mid}/parameters/",
                json=body,
            ).raise_for_status()
        return m

    # --- Mesajlar (Controller A_TO_B → Robot) ---
    msg("SetVelocity", "A_TO_B", [
        {"name": "vx", "type": "float"},
        {"name": "vy", "type": "float"},
    ])
    msg("SetDriveMode", "A_TO_B", [
        {"name": "mode", "type": "DriveMode"},
    ])
    msg("Stop", "A_TO_B", [])
    # Koleksiyon örneği: list<float> (dinamik waypoint listesi)
    msg("SetWaypoints", "A_TO_B", [
        {"name": "waypoints", "type": "float", "collection_kind": "list"},
    ])

    # --- Mesajlar (Robot B_TO_A → Controller) ---
    msg("ReportPosition", "B_TO_A", [
        {"name": "x", "type": "float"},
        {"name": "y", "type": "float"},
    ])
    msg("ReportStatus", "B_TO_A", [
        {"name": "code", "type": "uint8"},
    ])
    msg("ReportTelemetry", "B_TO_A", [
        {"name": "telemetry", "type": "RobotTelemetry"},
    ])
    # Koleksiyon örneği: array<uint8, 4> (sabit boyutlu sensör ID dizisi)
    msg("ReportSensorIds", "B_TO_A", [
        {"name": "sensor_ids", "type": "uint8", "collection_kind": "array", "array_size": 4},
    ])

    print("Mesajlar ve parametreler eklendi.")

    # --- Custom Tipler (bağımlılık sırasına göre: enum'lar önce) ---
    def add_enum(name, base_type, values):
        ct = session.post(f"{base}/projects/{pid}/types/", json={
            "name": name, "kind": "ENUM", "base_type": base_type,
        }).json()
        for v in values:
            session.post(f"{base}/projects/{pid}/types/{ct['id']}/fields", json={
                "name": v[0], "int_value": v[1], "order": v[1],
            }).raise_for_status()
        return ct

    def add_struct(name, fields):
        ct = session.post(f"{base}/projects/{pid}/types/", json={
            "name": name, "kind": "STRUCT",
        }).json()
        for i, f in enumerate(fields):
            session.post(f"{base}/projects/{pid}/types/{ct['id']}/fields", json={
                "name": f[0], "type_name": f[1], "order": i,
            }).raise_for_status()
        return ct

    def add_bitfield(name, base_type, bits):
        """bits: list of (field_name, bit_width)"""
        ct = session.post(f"{base}/projects/{pid}/types/", json={
            "name": name, "kind": "BITFIELD", "base_type": base_type,
        }).json()
        for i, (fname, bw) in enumerate(bits):
            session.post(f"{base}/projects/{pid}/types/{ct['id']}/fields", json={
                "name": fname, "bit_width": bw, "order": i,
            }).raise_for_status()
        return ct

    add_enum("DriveMode", "uint8", [
        ("IDLE", 0), ("FORWARD", 1), ("REVERSE", 2), ("ROTATE", 3),
    ])
    add_enum("FaultCode", "uint8", [
        ("NONE", 0), ("OVERCURRENT", 1), ("OVERHEAT", 2), ("ENCODER_FAIL", 3),
    ])
    # MotorFlags must be defined before MotorState (which references it)
    add_bitfield("MotorFlags", "uint8", [
        ("enabled",    1),
        ("stalled",    1),
        ("overheated", 1),
        ("reversed",   1),
    ])
    add_struct("Vec2", [("x", "float"), ("y", "float")])
    add_struct("MotorState", [
        ("rpm",        "float"),
        ("current_ma", "uint16"),
        ("mode",       "DriveMode"),
        ("flags",      "MotorFlags"),
    ])
    add_struct("RobotTelemetry", [
        ("position",    "Vec2"),
        ("left_motor",  "MotorState"),
        ("right_motor", "MotorState"),
        ("fault",       "FaultCode"),
        ("uptime_ms",   "uint32"),
    ])

    print("Custom tipler eklendi.")

    # --- ZIP üret ve example/ altına çıkar ---
    components = [ctrl, robot]
    for comp in components:
        r = session.get(
            f"{base}/projects/{pid}/components/{comp['id']}/generate",
            stream=True,
        )
        r.raise_for_status()
        with zipfile.ZipFile(io.BytesIO(r.content)) as zf:
            for entry in zf.namelist():
                # "Controller/Controller_Robot_Motion.hpp" → "Controller_Robot_Motion.hpp"
                filename = entry.split("/", 1)[-1] if "/" in entry else entry
                if not filename or filename in SKIP_FILES:
                    continue
                dest = os.path.join(EXAMPLE_DIR, filename)
                with zf.open(entry) as src, open(dest, "wb") as dst:
                    dst.write(src.read())
                print(f"  {filename}")

    print("\nSetup tamamlandı. Örnek dosyalar example/ altına yazıldı.")
    print("Not: main_robot.cpp ve main_controller.cpp güncellenmedi — bunları elle düzenleyin.")


if __name__ == "__main__":
    main()
