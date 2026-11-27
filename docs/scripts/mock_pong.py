"""Ping'e Pong ile cevap veren, handshake gönderen minimal sahte Robot (README görselleri için)."""
import json, socket, struct, sys, time, urllib.request
API = "http://localhost:8000"
def call(path, tok=None, body=None):
    req = urllib.request.Request(API + path, data=json.dumps(body).encode() if body else None,
                                 headers={"Content-Type": "application/json", **({"Authorization": "Bearer " + tok} if tok else {})})
    return json.load(urllib.request.urlopen(req))
tok = call("/auth/login", body={"username": "admin", "password": "admin"})["access_token"]
P = "/projects/1"
comps = {c["name"]: c["id"] for c in call(P + "/components/", tok)}
ctrl = next(i for i in call(P + "/interfaces/", tok) if i["name"] == "Control")
ids = {}
for s in call(f"{P}/interfaces/{ctrl['id']}/services/", tok):
    for m in call(f"{P}/interfaces/{ctrl['id']}/services/{s['id']}/messages/", tok):
        ids[m["name"]] = m["id"]
version = 0 if ctrl["has_draft_changes"] else ctrl["latest_version"]
hs = struct.pack(">IIIQ", ctrl["id"], comps["Robot"], version, int(ctrl["contract_hash"][:16], 16))
def frame(t, payload): return struct.pack(">HI", t, len(payload)) + payload
def recv_exact(s, n):
    buf = b""
    while len(buf) < n:
        chunk = s.recv(n - len(buf))
        if not chunk: raise ConnectionError
        buf += chunk
    return buf
port = int(sys.argv[1]) if len(sys.argv) > 1 else 9100
while True:
    try:
        s = socket.create_connection(("127.0.0.1", port))
    except OSError:
        time.sleep(0.3); continue
    print("connected", flush=True)
    try:
        s.sendall(frame(0xFF00, hs))
        while True:
            t, n = struct.unpack(">HI", recv_exact(s, 6)); payload = recv_exact(s, n)
            if t == ids["Ping"]:
                s.sendall(frame(ids["Pong"], payload))
    except OSError:
        print("disconnected", flush=True); s.close()
