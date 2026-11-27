<p align="center">
  <img src="docs/assets/banner.svg" alt="Yazit: define interfaces, generate code, test behaviour" width="100%">
</p>

Yazit is a web tool for the messages that travel between the parts of a system. Draw your
components, describe what each one sends to the other, and Yazit generates the code for every
component. Then it checks the real component against test scenarios over TCP.

Code generation targets C++17 today. Each component gets typed send methods, a handler
interface for incoming messages, a CMake project and a small transport library.

## What's inside

| Part                | What it's for                                                                                    |
| ------------------- | ------------------------------------------------------------------------------------------------ |
| **Canvas**          | Components and the interfaces between them, laid out on a canvas you can pan, zoom and rearrange |
| **Interface editor**| Services, messages and parameters; drag messages to reorder them                                  |
| **Types**           | Project-wide structs, enums and bitfields, with lists, fixed-size arrays and default values       |
| **Versions**        | Save an interface as v1, v2…, compare any two versions, or throw away unsaved changes             |
| **Releases**        | Named sets of interface versions; outdated or missing interfaces get a warning badge              |
| **Code preview**    | Every generated file for a component, viewable in the browser or downloadable as a ZIP           |
| **Test Tool**       | Scenarios that a local agent plays against your running component, with a live message log        |
| **Assistant (MCP)** | Lets Claude Code, OpenCode, Claude Desktop or Cursor read your projects and draft changes         |
| **Projects**        | Viewer, editor and owner roles per project; anyone can sign up                                    |

Every new account starts with a sample project, *Autonomous Robot System*. It has three
components, a version history, four releases, an unsaved draft and twelve test scenarios, so
every feature has something to show.

## A look around

<p align="center">
  <a href="docs/assets/screenshots/editor.webp"><img src="docs/assets/screenshots/editor.webp" alt="The interface editor next to the canvas"></a>
  <br><sub>Editing a message of the Control interface, with the canvas on the right</sub>
</p>

<table>
  <tr>
    <td width="50%"><a href="docs/assets/screenshots/code.webp"><img src="docs/assets/screenshots/code.webp" alt="Generated code preview"></a><br><sub>The generated files for the Robot component</sub></td>
    <td width="50%"><a href="docs/assets/screenshots/history.webp"><img src="docs/assets/screenshots/history.webp" alt="Version history and comparison"></a><br><sub>Version history: unsaved changes compared to v5</sub></td>
  </tr>
  <tr>
    <td width="50%"><a href="docs/assets/screenshots/releases.webp"><img src="docs/assets/screenshots/releases.webp" alt="Project releases"></a><br><sub>A release that pins older versions and leaves one interface out</sub></td>
    <td width="50%"><a href="docs/assets/screenshots/testtool.webp"><img src="docs/assets/screenshots/testtool.webp" alt="Test Tool with a run log"></a><br><sub>Test Tool: one scenario passed, one failed with the expected value</sub></td>
  </tr>
  <tr>
    <td width="50%"><a href="docs/assets/screenshots/assistant.webp"><img src="docs/assets/screenshots/assistant.webp" alt="Connecting an assistant over MCP"></a><br><sub>Ready-made setup commands for connecting an assistant</sub></td>
    <td width="50%"><a href="docs/assets/screenshots/login.webp"><img src="docs/assets/screenshots/login.webp" alt="Sign in page"></a><br><sub>Sign in, or create an account</sub></td>
  </tr>
</table>

The interface is in Turkish.

## Getting started

You need [Python](https://www.python.org) 3.12 and [Node.js](https://nodejs.org) 18 or
newer. To build the generated code you also need [CMake](https://cmake.org) and a C++17
compiler.

```sh
# 1. API on http://localhost:8000
cd backend
pip install -r requirements.txt
python -m uvicorn app.main:app --reload

# 2. Web UI on http://localhost:5173 (forwards /api to the backend)
cd frontend
npm install
npm run dev

# 3. Test agent on ws://127.0.0.1:8787 (only needed for the Test Tool)
cd test-agent
npm install
npm start
```

Open <http://localhost:5173> and choose **Hesap oluştur** (create account). The sample
project is already in your project list. To make a user from the command line instead:

```sh
cd backend
python -m scripts.create_user <username> <password> --sample   # --sample adds the sample project
```

On Windows, use `py` instead of `python`.

> [!NOTE]
> The database is a single SQLite file, `backend/idl.db`, created on first start. There are no
> migrations yet: after a schema change, delete the file or add the missing columns by hand.

## Using the generated code

Pick **Kodu üret** (generate code) next to a component and download the ZIP. For a component
`Robot` talking to `GroundStation` over a `Motion` service you get:

| File                                         | Contents                                                   |
| -------------------------------------------- | ---------------------------------------------------------- |
| `Robot_GroundStation_Motion.hpp/.cpp`        | The service: one `send…()` method per outgoing message      |
| `IRobot_GroundStation_MotionReceiver.hpp`    | Pure virtual handlers for incoming messages; you implement it |
| `IRobot_GroundStation_MotionSender.hpp`      | The outgoing side as an interface, for mocks in unit tests  |
| `Types.hpp`, `Serializer.hpp`                | Your structs, enums and bitfields, and big-endian encoding  |
| `CMakeLists.txt`, `example.cpp`              | A CMake project and a minimal program that opens a channel  |

The generated code only depends on `yazit::IChannel` from [`comm-lib/`](comm-lib). The library
ships a TCP client and a TCP server channel; to use another transport, implement `IChannel`
and link only `yazit-channel`. Point CMake at the library with `-DYAZIT_COMM_DIR=…`.

On every connection both sides send a handshake with the interface, the component and the
contract hash. A service stays silent until the other side matches, and prints why it doesn't
(wrong interface, wrong component, version or contract mismatch).

[`example/`](example) builds a real component from generated code and has a scenario to run
against it.

## Testing with the Test Tool

Scenarios are written from the point of view of the component under test. The test agent
plays every other component: an **IN** step sends a message to your component, an **OUT** step
waits up to 7 seconds for a message from it and compares each value.

1. Start the test agent (see above) and your component.
2. Open **Test aracı**, choose the components to test under **Aktif bileşenler**, and connect
   to the agent under **Yerel test ajanı**.
3. Set the role and port for each link. With **SERVER** the agent listens on `0.0.0.0:<port>`,
   so a component on another machine can connect to it; with **CLIENT** the agent connects to
   your component.
4. Press ▶ on a scenario. The log shows every message, decoded, with mismatches next to the
   expected value.

Component scenarios belong to one component. System scenarios describe a whole flow
(`Sender → Receiver`) and every component card shows its own part of it. Both can be exported
to and imported from `.idltest.json` files.

The agent runs on your own machine; the browser talks to it over `ws://127.0.0.1:8787`.

## Connecting an assistant

Yazit includes an [MCP](https://modelcontextprotocol.io) server. Open **Asistana bağla**
(connect an assistant), create a personal access token and copy the setup command for your
client. The assistant can read projects, interfaces, types and generated code, add components,
messages, parameters and types as unsaved changes, and write test scenarios. It cannot delete
anything or save a version: that stays with you in the web UI. A read-only token can only read.

To build the MCP package yourself: `cd mcp-server && npm install && npm run build`. The backend
serves it under `/mcp/`.

## Configuration

| Variable                   | Default                         | Meaning                                                   |
| -------------------------- | ------------------------------- | --------------------------------------------------------- |
| `YAZIT_SECRET_KEY`         | random, kept in `backend/.secret_key` | Signs login tokens (`IDL_SECRET_KEY` also works)     |
| `YAZIT_ALLOW_REGISTRATION` | `1`                             | `0` hides sign-up; users are then made with `create_user` |
| `YAZIT_DATABASE_URL`       | `sqlite:///./idl.db`            | Database the backend uses (relative to `backend/`)        |
| `YAZIT_MCP_DIST`           | `mcp-server/dist`               | Where the backend finds the MCP package it serves         |
| `TEST_AGENT_HOST` / `_PORT`| `127.0.0.1` / `8787`            | Address the test agent listens on                         |
| `TEST_AGENT_ORIGINS`       | none (localhost is always allowed) | Other web addresses of Yazit that may use the test agent, comma-separated |

## Security

Passwords are stored as bcrypt hashes and logins expire after 8 hours. Personal access tokens
are stored only as hashes, can be read-only, and can be revoked at any time; they never give
more rights than their owner has. People see only the projects they are members of.

Without `YAZIT_SECRET_KEY`, the backend makes a random signing key on first start and keeps it
in `backend/.secret_key`; keep that file private.

The test agent opens TCP connections and listening ports on your machine when you run a
scenario, and nothing else. It only accepts browser connections from `localhost`; if your
Yazit runs at another address, add it to `TEST_AGENT_ORIGINS`. Run it only while you are testing.

## Status

This is the first release, **v0.1.0**. Things to know:

- TCP is the only built-in transport, and code is generated for C++17 only.
- A message's ID is its database ID. Resetting the database changes every ID, so code
  generated before and exported scenarios stop matching.
- Message IDs are 16-bit and shared by all projects on a server.
- In IN steps and inside structs, the Test Tool sends enum values as numbers only; write `2`,
  not `RobotMode::Autonomous`.
- Automated tests cover the API, versioning and code generation; CI also compiles the generated
  code on Linux and Windows. The web UI has no tests beyond the type check.

Found a bug or have an idea? Please open an issue.

## Repository layout

| Folder         | Contents                                                              |
| -------------- | --------------------------------------------------------------------- |
| `backend/`     | FastAPI API, SQLite database and the code generator (Jinja2)          |
| `frontend/`    | React + TypeScript web UI (Vite, React Flow, Tailwind)                |
| `comm-lib/`    | C++17 transport library: `IChannel` and the TCP channels              |
| `test-agent/`  | Node.js test agent used by the Test Tool                              |
| `mcp-server/`  | MCP server for assistants                                             |
| `example/`     | A C++ application built from generated code, with a test scenario     |
| `demo/`        | Scripts that build demo data through the API                          |

## Contributing

```sh
cd backend && pip install -r requirements-dev.txt && python -m pytest   # API, versioning, codegen
cd frontend && npm run build        # type-checks and builds the web UI
cmake -B build comm-lib && cmake --build build
```

CI runs all of these on every push and pull request, and also compiles the code generated for
the sample project against `comm-lib` on Linux and Windows. See [CHANGELOG.md](CHANGELOG.md)
for what changed in each release.

Commits follow [Conventional Commits](https://www.conventionalcommits.org) in English.
[CLAUDE.md](CLAUDE.md) and [AGENTS.md](AGENTS.md) describe the architecture and the rules the
code follows.

## License

[MIT](LICENSE)
