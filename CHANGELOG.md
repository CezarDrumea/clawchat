# Changelog

This file tracks the repository history from the first implementation commit onward.

## 2026-03-26

### `3052f2e` `feat: scaffold openclaw bring-up and gateway probe`

- Added the initial Docker Compose setup for OpenClaw and the backend probe.
- Added the first OpenClaw config mount and workspace/runtime directories.
- Scaffolded the backend workspace and a raw Gateway probe for protocol bring-up.

### `df286ff` `feat: implement openclaw gateway handshake`

- Replaced the probe-only backend flow with a real Gateway client handshake.
- Added persisted device identity and device-token reuse across restarts.
- Verified the pairing and reconnect flow against the OpenClaw Gateway.

### `b6669a9` `feat: add streaming chat loop and sse bridge`

- Added the backend chat loop and SSE bridge for browser streaming.
- Added the first minimal frontend chat experience on top of the backend.
- Wired message send, stream subscription, and session fanout together.

### `67356d7` `fix: stabilize streaming chat flow`

- Fixed SSE lifecycle issues that caused repeated reconnect/request storms.
- Fixed chat stream mapping and final-event handling so assistant runs completed correctly.
- Wired Anthropic environment handling into the Dockerized stack.

### `dd9b028` `feat: add chat history hydration and abort controls`

- Added transcript hydration from Gateway history on reload.
- Added active-run abort/stop support and bounded run-log inspection.
- Persisted the expected session lifecycle behavior after refresh and restart.

### `acf9703` `feat: package reviewer-ready docker stack`

- Added a reviewer-ready top-level Docker flow for the app stack.
- Added the Dockerized frontend/nginx layer and README setup instructions.
- Verified the app could be brought up from a single Compose command.

### `d30e4c0` `feat: redesign chat ui and add config editor`

- Rebuilt the frontend around the new visual direction and theme system.
- Added the settings drawer and OpenClaw config editor UI.
- Changed config writing to emit valid JSON instead of JS-like object syntax.

### `35049ec` `feat: add workspace attachments and chat polish`

- Added session-level workspace-backed file attachments.
- Added attachment upload, listing, removal, and attachment-aware chat context.
- Added message attachment indicators, markdown-style formatting, Enter-to-send, and additional UI polish.

### `276f80f` `refactor: reorganize client components and types`

- Split the large chat workbench into component-oriented frontend modules.
- Moved shared frontend types into `client/src/types`.
- Added shared API parsing helpers and removed placeholder `.gitkeep` files.

### `af907d2` `chore: ignore runtime workspace state`

- Updated `.gitignore` so generated OpenClaw workspace/runtime state stays out of git.
- Kept the repo clean after removing `.gitkeep` placeholders from runtime directories.
