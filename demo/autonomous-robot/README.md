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

- `robot-scenarios.idltest.json`: Test Tool scenarios for the Robot component
- `message-ids.json`: message IDs used by `mock_robot.py`

Re-run `seed.py` after resetting the database. It refuses to run if the project already exists.

## Running the Test Tool scenarios

The scenarios test **Robot** as the real component, and the agent plays GroundStation. `mock_robot.py` stands in for a real Robot build:

```bash
py demo/autonomous-robot/mock_robot.py          # TCP server on 127.0.0.1:9000
cd test-agent && npm start                      # ws://127.0.0.1:8787
```

In the UI:

1. Open the project, then **Test Tool**, and mark **Robot** as active.
2. In Robot's connection settings, set the GroundStation link to role `CLIENT` (the simulated GroundStation connects to the Robot server), host `127.0.0.1`, port `9000`.
3. Connect to the agent, then import `robot-scenarios.idltest.json` on the Robot card.
4. Run the scenarios.

| Scenario | Expected |
|---|---|
| 1 - Ping / Pong | pass |
| 2 - Switch to autonomous and move to target (nested struct telemetry) | pass |
| 3 - Follow path (`list<Pose>`) | pass |
| 4 - Emergency stop and error report (`bool`, `uint16`, `string`) | pass |
| 5 - Intentional FAIL | fail on `Pong.seq`: expected 8, got 7 |

Enum values in `IN` steps and inside structs are numeric (`2` = Autonomous), because the agent resolves enum names only for top-level `OUT` params.
