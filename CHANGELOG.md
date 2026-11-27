# Changelog

All notable changes to Yazit are listed here. Versions follow [Semantic Versioning](https://semver.org);
while the version is 0.x, the wire format, database schema and scenario files may still change.

## [0.1.0] - 2026-11-27

First public release.

### Design
- Canvas of components and the interfaces between them; services, messages and parameters
  with drag-and-drop ordering.
- Project-wide structs, enums and bitfields; parameters and fields can be lists or fixed-size
  arrays, struct fields can have default values.
- Validation that blocks saving on undefined types, unsized arrays, duplicate names, invalid
  C++ names, overflowing bitfields and reserved message IDs.

### Versions and releases
- Unsaved changes are drafts; "save version" freezes an interface as v1, v2, … (numbers can be
  skipped). Compare any two versions or discard the draft back to the last version.
- Changing a shared type marks every interface that uses it as changed.
- Named project releases pick one version per interface; outdated or missing interfaces get a
  warning badge in the editor.

### Code generation (C++17)
- Per-component ZIP: typed `send*()` methods, `I…Sender` / `I…Receiver` interfaces, `Types.hpp`,
  `Serializer.hpp` (big-endian, bounds-checked reads), CMake project and example.
- Interface handshake on connect: interface, component, version and contract hash are checked
  before any message is sent or accepted.
- `comm-lib`: header-only `yazit::IChannel` (`yazit-channel`) and TCP client/server channels
  (`yazit-comm`) with reconnect.

### Test Tool
- Component scenarios (IN/OUT steps) and system scenarios projected onto each component.
- Local test agent that simulates the other side over TCP, several links per run, checks the
  handshake and compares decoded values; message log with raw bytes for unexpected frames.
- Scenario library with import/export (`.idltest.json`).

### Collaboration and assistants
- Users, project membership with Viewer / Editor / Owner roles, open sign-up that can be turned
  off; new users get a sample project.
- Personal access tokens (optionally read-only) and an MCP server so assistants can read
  projects and add draft changes and test scenarios.

### Security
- Without `YAZIT_SECRET_KEY`, a random login signing key is generated and kept in
  `backend/.secret_key`.
- The test agent accepts browser connections only from localhost and the addresses in
  `TEST_AGENT_ORIGINS`.

[0.1.0]: https://github.com/bahadirmaktav/yazit/releases/tag/v0.1.0
