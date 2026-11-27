# AGENTS.md

Yazit (formerly IDL Studio): define component-to-component messaging interfaces in a web UI, generate C++17 code per component, and verify components with a local test tool. `CLAUDE.md` holds the full architecture notes; this file is the short version.

## Repo shape (don't mix concerns)
- `backend/`: FastAPI + SQLAlchemy + SQLite (`idl.db`) + Jinja2 codegen (`app/codegen/generator.py`).
- `frontend/`: React 18 + Vite + TypeScript SPA; API calls go through the `/api` proxy.
- `test-agent/`: local Node.js WebSocket runtime (`ws://127.0.0.1:8787`) used by the Test Tool page; keeps test execution off the backend.
- `comm-lib/`: standalone C++17 library: header-only `yazit-channel` (`yazit::IChannel`) + static `yazit-comm` (TCP channels). Generated code links only `yazit-channel`; another transport just implements `IChannel`.
- `example/`: generated code + `controller_app` linking `yazit-comm`; the Robot side is simulated by the Test Tool (`example/test-scenarios/controller-motion.idltest.json`).
- `demo/autonomous-robot/`: `seed.py` builds a sample project through the API and writes Test Tool scenarios with the real DB message IDs; `mock_robot.py` is a fake Robot TCP server to run them against. See its README.

## Commands you're likely to guess wrong
- On Windows use `py`, not `python`.
- Backend dev server (from `backend/`): `py -m uvicorn app.main:app --reload`.
- Create backend user (from `backend/`): `py -m scripts.create_user <username> <password>`. Running `py scripts/create_user.py` fails with `ModuleNotFoundError: No module named 'app'`.
- Frontend (from `frontend/`): `npm install`, then `npm run dev` or `npm run build`.
- Test agent (from `test-agent/`): `npm install`, then `npm start`.
- Build comm-lib (repo root): `cmake -B build comm-lib/ && cmake --build build/`.
- Build example on Windows: use PowerShell + Ninja (`cmake -G Ninja ..` inside `example/build`); Bash/MSYS2 has PATH issues. Only `controller_app` is built.

## Critical behavior and gotchas
- DB schema is created via `Base.metadata.create_all()` at startup; no migration tool. It never adds/drops columns on existing tables: delete `backend/idl.db` (loses all data) or add the columns with `ALTER TABLE`.
- Generated message type IDs are the DB `message.id` values. Recreating the DB changes them and invalidates previously generated code and exported scenario files. IDs are never reused: a `before_insert` listener assigns them from the `id_counters` table, because interface version snapshots store them.
- Interface edits are drafts; only `POST .../versions/` freezes a version (contract snapshot + sha256 that includes the transitive custom types, see `backend/app/versioning/contract.py`). Draft changes can be discarded (`POST .../versions/discard`), which rewrites the interface from its latest snapshot keeping message IDs; contract types are ordered by name so a recreated type keeps the hash. Project releases pick one version per interface and stay editable. Code generation uses the live state. On every connect (`IChannel::setConnectedHandler`) each generated service sends a handshake (message `0xFF00`: uint32 interface_id, uint32 sender_id, uint32 version, uint64 first 8 bytes of the contract sha256) written like any other message; the receiver checks interface, sender component, version and hash in that order, logs the first mismatch and exchanges data only after a match. Another transport only has to call the connected handler. The test agent sends and checks the handshakes the UI puts on each link and emits `run.link.handshake`; any mismatch fails the run.
- Frontend Vite proxy strips the `/api` prefix and forwards to `http://localhost:8000` (`frontend/vite.config.ts`); keep the client base URL as `/api`.
- Updates use `PATCH`; collection routes have a trailing slash (`POST /projects/`).
- JWT secret comes from `YAZIT_SECRET_KEY` (legacy `IDL_SECRET_KEY`); without it a random key is generated once into `backend/.secret_key` (gitignored, `backend/app/auth/jwt.py`).
- The test agent only accepts browser WebSocket connections from localhost origins plus `TEST_AGENT_ORIGINS`, since it can open TCP connections and listening ports.
- Passwords are SHA-256 pre-hashed before bcrypt to stay under bcrypt's length limit; do not "simplify" this unless you migrate stored hashes.

## Test Tool semantics
- A scenario belongs to the real component under test; the agent plays the peer.
- `IN` step: the agent encodes and sends the message to the real component. `OUT` step: the agent waits (7 s) for that `messageId` from the real component and compares decoded params with expected values.
- A run opens one TCP link per simulated peer (`plan.links[]`). The UI role is the simulated peer's (the agent's) role, with automatic fallback (client refused -> server, port in use -> client).
- Scenarios are stored in the DB (component and system scenarios); link settings and active components live only in UI state. Export/import uses `.idltest.json`.
- Known limitation: enum names are resolved to numbers only for top-level `OUT` params; use numeric enum values in `IN` steps and inside structs.

## Verification focus (no test suite exists)
- Frontend: `npm run build` catches TS + bundling issues.
- Backend: start the server and hit `GET /health`; for protected routes, log in with a created user.
- Codegen: verify through `GET /projects/{id}/components/{id}/generate` (ZIP) and `/preview` (JSON).
- Test Tool smoke flow:
  1. Start backend, frontend and test-agent.
  2. Open a project -> Test Tool tab -> open the runner page (`/projects/:id/test-tool`).
  3. Mark the component under test as active; fill host/port/role for its peer link.
  4. Connect to the agent (`ws://127.0.0.1:8787`), import or build a scenario, run it and check the event log (`run.started`, `run.step.result`, `run.finished`).
- C++: build `comm-lib/`, and `example/` if the change affects generated code or the service layer.

## Integration facts that affect edits
- `comm-lib/include/yazit/IChannel.hpp`: handlers and reconnect interval must be set before `open()`; `close()` must not be called in `Idle`. Keep generated/example usage aligned.
- `frontend/src/api/client.ts` clears the token and redirects to `/login` on 401; keep the auth flow compatible.
- The test agent re-implements wire framing and serialization in JS (`test-agent/src/index.js`); keep it in sync with `generator.py` and `Serializer.hpp` when the wire format changes. The same applies to the interface handshake (`generator.py` service templates ↔ `encodeHandshake`/`decodeHandshake`).

## Conventions
- Commits: Conventional Commits, in English, no `Co-Authored-By` trailer.
- Design notes and temporary plans go in `.plans/` (gitignored).
