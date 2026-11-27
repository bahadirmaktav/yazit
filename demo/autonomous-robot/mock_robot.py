"""
Fake "Robot" component for the Autonomous Robot System demo.

TCP servers speaking the wire format of the generated code, so Test Tool
scenarios can run against it without building any C++:

    [msg_type u16 BE][payload_size u32 BE][payload]

- GroundStation link on --port (default 9000)
- Camera link on --camera-port (default 9001), used by the system scenarios

Message IDs are read from message-ids.json (written by seed.py).

Usage:
    py demo/autonomous-robot/mock_robot.py [--host 127.0.0.1] [--port 9000] [--camera-port 9001]
"""
import argparse
import json
import pathlib
import socket
import struct
import threading
import time

HERE = pathlib.Path(__file__).resolve().parent
POSE = struct.Struct(">ddf")  # x: double, y: double, heading: float
AUTONOMOUS = 2
HD = 1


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


class Robot:
    def __init__(self, ids):
        self.ids = ids
        self.names = {v: k for k, v in ids.items()}
        self.lock = threading.Lock()
        self.links = {"gs": None, "camera": None}
        self.mode, self.pose = 0, (0.0, 0.0, 0.0)
        self.next_request_id = 1

    def send(self, link, name, payload=b""):
        with self.lock:
            conn = self.links[link]
        if conn is None:
            print(f"  [{link}] not connected, dropping {name}", flush=True)
            return
        try:
            conn.sendall(struct.pack(">HI", self.ids[name], len(payload)) + payload)
            print(f"  [{link}] -> {name}", flush=True)
        except OSError:
            pass

    def camera_connected(self, timeout=1.0):
        # The agent opens every link of a run up front; give the accept thread a moment
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            with self.lock:
                if self.links["camera"] is not None:
                    return True
            time.sleep(0.02)
        return False

    # --- GroundStation -> Robot
    def on_gs(self, name, payload):
        if name == "Ping":
            self.send("gs", "Pong", payload[:4])
        elif name == "SetMode":
            self.mode = payload[0]
            if self.mode == AUTONOMOUS and self.camera_connected():
                self.send("camera", "Configure", bytes([HD, 30]))
        elif name == "MoveTo":
            self.pose = POSE.unpack_from(payload, 0)
            self.send("gs", "MoveCompleted", POSE.pack(*self.pose) + b"\x01")
            battery = struct.pack(">fB?", 12.5, 87, False)
            telemetry = POSE.pack(*self.pose) + battery + bytes([self.mode]) + struct.pack(">Q", 1000)
            self.send("gs", "TelemetryUpdate", telemetry)
            if self.camera_connected():
                self.send("camera", "TakeSnapshot", struct.pack(">I", self.next_request_id))
                self.next_request_id += 1
        elif name == "FollowPath":
            (count,) = struct.unpack_from(">I", payload, 0)
            if count:
                self.pose = POSE.unpack_from(payload, 4 + (count - 1) * POSE.size)
            self.send("gs", "MoveCompleted", POSE.pack(*self.pose) + b"\x01")
        elif name == "Stop":
            self.send("gs", "MoveCompleted", POSE.pack(*self.pose) + b"\x00")
            desc = b"Emergency stop"
            self.send("gs", "ErrorReport", struct.pack(">HI", 501, len(desc)) + desc)
            self.pose = (0.0, 0.0, 0.0)

    # --- Camera -> Robot
    def on_camera(self, name, payload):
        if name == "ObstacleDetected":
            desc = b"Obstacle ahead"
            self.send("gs", "ErrorReport", struct.pack(">HI", 601, len(desc)) + desc)

    def serve(self, link, host, port):
        handler = self.on_gs if link == "gs" else self.on_camera
        srv = socket.create_server((host, port))
        print(f"[mock-robot] {link} link listening on {host}:{port}", flush=True)
        while True:
            conn, addr = srv.accept()
            print(f"[mock-robot] {link} connected: {addr[0]}:{addr[1]}", flush=True)
            with self.lock:
                self.links[link] = conn
                # Each run opens fresh links; start from a clean state like a restarted Robot
                if link == "camera":
                    self.next_request_id = 1
                else:
                    self.mode, self.pose = 0, (0.0, 0.0, 0.0)
            try:
                while True:
                    msg_type, size = struct.unpack(">HI", recv_exact(conn, 6))
                    payload = recv_exact(conn, size)
                    name = self.names.get(msg_type, "?")
                    print(f"  [{link}] <- {name} (id={msg_type}, {size} B)", flush=True)
                    handler(name, payload)
            except (ConnectionError, OSError):
                pass
            finally:
                with self.lock:
                    if self.links[link] is conn:
                        self.links[link] = None
                conn.close()
                print(f"[mock-robot] {link} disconnected", flush=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=9000, help="GroundStation link")
    ap.add_argument("--camera-port", type=int, default=9001, help="Camera link")
    args = ap.parse_args()

    robot = Robot(load_ids())
    threading.Thread(target=robot.serve, args=("camera", args.host, args.camera_port), daemon=True).start()
    try:
        robot.serve("gs", args.host, args.port)
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
