# AGENTS.md

## Repo shape (don’t mix concerns)
- `backend/`: FastAPI + SQLAlchemy + SQLite (`idl.db`) + Jinja2 codegen.
- `frontend/`: React 18 + Vite + TypeScript SPA; API calls go through `/api` proxy.
- `test-agent/`: local Node.js WebSocket runtime (`ws://127.0.0.1:8787`) used by Test Tool UI; keeps test execution off backend.
- `comm-lib/`: standalone C++17 static library `idl-comm` (TCP channels behind `IChannel`).
- `example/`: generated-style C++ sample that links `idl-comm` and builds `robot_app` + `controller_app`.

## Commands you’re likely to guess wrong
- Backend dev server (from `backend/`): `python -m uvicorn app.main:app --reload`.
- Create backend user (from `backend/`): `python scripts/create_user.py <username> <password>`.
- Frontend (from `frontend/`): `npm install`, then `npm run dev` or `npm run build`.
- Test agent (from `test-agent/`): `npm install`, then `npm start`.
- Build comm-lib (repo root): `cmake -B build comm-lib/ && cmake --build build/`.

## Critical behavior and gotchas
- Backend DB schema is created via `Base.metadata.create_all()` at startup (`backend/app/main.py`); no migration tool is configured. Schema changes usually require deleting `backend/idl.db`.
- Frontend Vite proxy strips `/api` prefix and forwards to `http://localhost:8000` (`frontend/vite.config.ts`); keep frontend client base URL as `/api`.
- JWT secret comes from `IDL_SECRET_KEY` with an insecure fallback default in code (`backend/app/auth/jwt.py`); avoid relying on default outside local dev.
- Passwords are SHA-256 pre-hashed before bcrypt to stay under bcrypt length limits (`backend/app/auth/jwt.py`); do not “simplify” this unless you migrate stored hashes.

## Verification focus (no full test suite exists)
- Frontend: run `npm run build` to catch TS + bundling issues.
- Backend: start server and hit `/health`; for auth-protected routes, validate with a created user.
- Test Tool smoke flow:
  1. Start backend (`backend/`) and frontend (`frontend/`).
  2. Start local agent (`test-agent/`) and keep it running.
  3. Open project editor -> `Test Araci` tab.
  4. Set component modes so at least one interface is `REAL <-> SIMULATOR`; fill host/port/role for both sides.
  5. Connect agent from UI (`ws://127.0.0.1:8787`), then use `Run Baslat` / `Run Durdur` and verify event log (`agent.health`, `run.started`, `run.stopped`, heartbeat).
- C++: build `comm-lib/` (and `example/` if your change affects generated/service-layer integration).

## Integration facts that affect edits
- `backend/app/routers/codegen.py` exposes component-scoped `/generate` (ZIP download) and `/preview`; codegen changes should be verified through these routes.
- `comm-lib/include/idl/IChannel.hpp`: handlers/reconnect interval are intended to be set before `open()`; keep generated/example usage aligned.
- `frontend/src/api/client.ts` enforces 401 handling by clearing token + redirecting to `/login`; keep auth flow compatible with this behavior.
- `frontend/src/components/panels/TestToolPanel.tsx` currently derives test cards from `REAL/SIMULATOR` component pairing; runtime host/port/role live in UI config (not backend schema yet).
