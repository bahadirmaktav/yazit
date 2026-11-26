"""
Fake "Robot" component for the Autonomous Robot System demo.

A TCP server speaking the wire format of the generated code, so Test Tool
scenarios can run against it without building any C++:

    [msg_type u16 BE][payload_size u32 BE][payload]

Message IDs are read from message-ids.json (written by seed.py).

Usage:
    py demo/autonomous-robot/mock_robot.py [--host 127.0.0.1] [--port 9000]
"""
import argparse
import json
import pathlib
import socket
import struct

HERE = pathlib.Path(__file__).resolve().parent
POSE = struct.Struct(">ddf")  # x: double, y: double, heading: float


def load_ids():
    path = HERE / "message-ids.json"
    if not path.exists():
        raise SystemExit(f"{path} not found; run seed.py first.")
    ids = json.loads(path.read_text(encoding="utf-8"))
    return {key.rsplit("/", 1)[-1]: value for key, value in ids.items()}


def recv_exact(conn, n):
    buf = b""
    while len(buf) < n:
        chunk = conn.recv(n - len(buf))
        if not chunk:
            raise ConnectionError("peer closed")
        buf += chunk
    return buf


def send(conn, msg_type, payload=b""):
    conn.sendall(struct.pack(">HI", msg_type, len(payload)) + payload)


def handle(conn, ids):
    mode, pose = 0, (0.0, 0.0, 0.0)
    names = {v: k for k, v in ids.items()}
    while True:
        msg_type, size = struct.unpack(">HI", recv_exact(conn, 6))
        payload = recv_exact(conn, size)
        name = names.get(msg_type, "?")
        print(f"  <- {name} (id={msg_type}, {size} B)", flush=True)

        if name == "Ping":
            send(conn, ids["Pong"], payload[:4])
        elif name == "SetMode":
            mode = payload[0]
        elif name == "MoveTo":
            pose = POSE.unpack_from(payload, 0)
            send(conn, ids["MoveCompleted"], POSE.pack(*pose) + b"\x01")
            battery = struct.pack(">fB?", 12.5, 87, False)
            telemetry = POSE.pack(*pose) + battery + bytes([mode]) + struct.pack(">Q", 1000)
            send(conn, ids["TelemetryUpdate"], telemetry)
        elif name == "FollowPath":
            (count,) = struct.unpack_from(">I", payload, 0)
            if count:
                pose = POSE.unpack_from(payload, 4 + (count - 1) * POSE.size)
            send(conn, ids["MoveCompleted"], POSE.pack(*pose) + b"\x01")
        elif name == "Stop":
            send(conn, ids["MoveCompleted"], POSE.pack(*pose) + b"\x00")
            desc = b"Emergency stop"
            send(conn, ids["ErrorReport"], struct.pack(">HI", 501, len(desc)) + desc)
            pose = (0.0, 0.0, 0.0)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=9000)
    args = ap.parse_args()

    ids = load_ids()
    srv = socket.create_server((args.host, args.port))
    print(f"[mock-robot] listening on {args.host}:{args.port}", flush=True)
    while True:
        conn, addr = srv.accept()
        print(f"[mock-robot] connected: {addr[0]}:{addr[1]}", flush=True)
        try:
            handle(conn, ids)
        except (ConnectionError, OSError):
            pass
        finally:
            conn.close()
            print("[mock-robot] disconnected", flush=True)


if __name__ == "__main__":
    main()
