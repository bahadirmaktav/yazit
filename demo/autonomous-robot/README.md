# Autonomous Robot System demo

A sample project for exploring the editor, code generation and the Test Tool.

**Components:** GroundStation, Robot, Camera

**Custom types**

| Type | Kind | Contents |
|---|---|---|
| `RobotMode` | enum | Idle, Manual, Autonomous, Emergency |
| `CameraResolution` | enum | SD, HD, FullHD |
| `Pose` | struct | x: double, y: double, heading: float |
| `BatteryStatus` | struct | voltage: float, percent: uint8, charging: bool |
| `Telemetry` | struct | pose: Pose, battery: BatteryStatus, mode: RobotMode, timestamp_ms: uint64 |

**Interfaces**

| Interface | Components | Services and messages |
|---|---|---|
| Control | GroundStation ↔ Robot | **Motion:** MoveTo, Stop, SetMode, FollowPath (`list<Pose>`), MoveCompleted · **Status:** TelemetryUpdate, ErrorReport, Ping, Pong |
| Vision | Robot ↔ Camera | **Capture:** Configure, TakeSnapshot, SnapshotReady (`list<uint8>`), ObstacleDetected (`int16[4]`) |
| VideoStream | GroundStation ↔ Camera | **Streaming:** StartStream, StopStream, StreamStatus |

## Setup

Run from the repo root, with the backend running (`py -m uvicorn app.main:app --reload` in `backend/`):

```bash
cd backend && py -m scripts.create_user demo demo123 && cd ..   # skip if the user exists
py demo/autonomous-robot/seed.py                                  # --url / --user / --password to override
```

`seed.py` creates the project and writes two files next to it, both gitignored because message IDs come from the local database:

- `robot-scenarios.idltest.json`: the Robot component scenarios as an importable file
- `message-ids.json`: message IDs used by `mock_robot.py`

Re-run `seed.py` after resetting the database. It refuses to run if the project already exists.

Then write the Test Tool scenarios into the database:

```bash
py demo/autonomous-robot/seed_scenarios.py          # --reset replaces the project's existing scenarios
```

It adds the five Robot scenarios below as Robot component scenarios (on the Robot card) and three system scenarios to the scenario library. Message IDs are read from the project, so it works with any database.

Optionally add sample users and a version history:

```bash
py demo/autonomous-robot/seed_history.py            # --url / --user / --password to override
```

- Users `ayse`, `mehmet` (EDITOR), `elif` (OWNER), `zeynep`, `can` (VIEWER) join the project. `burak`, `deniz`, `selin`, `emre` and `okan` are registered but not members, so you can try adding them. Every user has the `--password` password (default `demo123`).
- Interface versions are saved as `ayse` / `mehmet`: Control v1, v2, v3, v5 (v4 skipped on purpose), Vision v1–v4, VideoStream v1–v3. VideoStream v3 comes only from a shared type change (`CameraResolution` gets `UHD`).
- Releases: `1.1.0` (all v2), `1.2.0-rc` (mixed versions, no VideoStream) and `2.0.0` (latest versions).
- Control is left with unsaved draft changes, so you can try the draft diff and **Geri al**.
- A second project, *Warehouse Conveyor*, is owned by `ayse`. `demo` is a VIEWER there, so you can see the read-only editor.

Changes only touch new messages and types, or properties that keep the wire format (message order, new enum values, default values). The Robot scenarios and `mock_robot.py` keep working. If the history already exists, the script skips the interface changes.

## Running the Test Tool scenarios

The scenarios test **Robot** as the real component; the agent plays GroundStation and Camera. `mock_robot.py` stands in for a real Robot build:

```bash
py demo/autonomous-robot/mock_robot.py          # GroundStation link on 127.0.0.1:9000, Camera link on 127.0.0.1:9001
cd test-agent && npm start                      # ws://127.0.0.1:8787
```

In the UI:

1. Open the project, then **Test Tool**, and mark only **Robot** as active.
2. In Robot's connection settings, set both links to role `CLIENT` (the simulated peers connect to the Robot servers), host `127.0.0.1`: GroundStation port `9000`, Camera port `9001`.
3. Connect to the agent and run the scenarios on the Robot card.

| Scenario | Kind | Expected |
|---|---|---|
| 1 - Ping / Pong | Robot | pass |
| 2 - Switch to autonomous and move to target (nested struct telemetry) | Robot | pass |
| 3 - Follow path (`list<Pose>`) | Robot | pass |
| 4 - Emergency stop and error report (`bool`, `uint16`, `string`) | Robot | pass |
| 5 - Intentional FAIL | Robot | fail on `Pong.seq`: expected 8, got 7 |
| Boot flow | System, on the Robot card | pass: 4 of 6 steps run over two links; the 2 GroundStation ↔ Camera steps are skipped (eye icon shows them) |
| Obstacle while moving | System, on the Robot card | pass: 5 steps across GroundStation and Camera links (`list<uint8>`, `int16[4]`) |
| Video stream | System, library only | GroundStation ↔ Camera only; add it to the Robot card with **Add from library** to see all 4 steps skipped |

Things to try with the library (**Scenarios** in the top bar):

- Mark **Camera** active as well: the Robot ↔ Camera steps of the system scenarios become skipped on the Robot card (both sides are real), and the Camera card can link the same system scenarios from its own point of view.
- Remove a scenario from the Robot card (unlink icon): it stays in the library marked "not on a card", and **Add from library** brings it back.
- Edit a system scenario in the library: every card it is linked to picks up the change.

`robot-scenarios.idltest.json` still holds the five Robot scenarios for trying import; importing adds copies next to the existing ones.

Enum values in `IN` steps and inside structs are numeric (`2` = Autonomous), because the agent resolves enum names only for top-level `OUT` params.
