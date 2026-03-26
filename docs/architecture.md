# Architecture Decisions And Trade-Offs

## Overview

ClawChat is a thin product layer on top of the official OpenClaw Gateway. The repository intentionally avoids reimplementing OpenClaw itself and instead focuses on three concerns:

- browser-facing chat UX
- backend ownership of Gateway protocol/auth/session behavior
- operational convenience around local setup and OpenClaw config management

At runtime the system is split into three services:

- `openclaw-gateway`: the official OpenClaw image and the actual Gateway/runtime
- `server`: a Node/TypeScript backend that owns Gateway protocol communication
- `client`: the browser UI served by nginx

## Core Runtime Flow

1. The browser sends chat requests to the backend over HTTP.
2. The backend maintains the authenticated Gateway connection and sends `chat.send`.
3. Gateway events are reduced by the backend into session state and streamed to the browser over SSE.
4. The browser renders the transcript from snapshots plus streamed assistant events.

## Key Decisions

### 1. Backend owns Gateway auth and pairing

The browser never receives:

- the Gateway token
- device identity keys
- pairing state
- device tokens

Why:

- keeps secrets out of the browser
- centralizes the Gateway protocol in one place
- makes reconnect/pairing/history behavior deterministic

Trade-off:

- the server is more complex than a direct browser-to-Gateway design
- every user interaction depends on the backend being healthy

### 2. Browser transport uses SSE, not browser WebSockets

The backend talks to OpenClaw over WebSocket, but the browser consumes a one-way SSE stream.

Why:

- simpler browser event flow
- easier proxying through nginx
- straightforward snapshot + event streaming model

Trade-off:

- SSE is one-way, so browser commands still go through separate HTTP endpoints
- a richer duplex browser protocol would allow more direct interaction patterns

### 3. OpenClaw is the source of truth for conversation history

Reload hydration is driven by Gateway/session history rather than a separate app database.

Why:

- avoids duplicating transcript persistence in two systems
- keeps the app aligned with actual Gateway session state
- reduces custom storage surface area

Trade-off:

- the app is more coupled to OpenClaw’s history semantics
- history behavior is constrained by what the Gateway exposes

### 4. Attachments are workspace-backed, not native multimodal payloads

Attachments are stored in the mounted OpenClaw workspace and referenced in later messages for the current session.

Why:

- accepts arbitrary file types without needing model-specific media payloads
- works within the existing text-based `chat.send` path
- keeps attachments visible and inspectable in the runtime workspace

Trade-off:

- support means “available in workspace”, not “guaranteed to be understood by the model”
- binary/media understanding depends on OpenClaw tooling and model capabilities
- this is less sophisticated than a true native multimodal transport

### 5. Config editing is form-driven for common fields

The app exposes a small config editor that rewrites `openclaw/config/openclaw.json`.

Why:

- avoids requiring manual JSON edits for the most common local settings
- lowers setup friction for reviewers and first-time users

Trade-off:

- the UI only covers a subset of the full OpenClaw config surface
- advanced Gateway configuration still belongs in the underlying JSON/config model

### 6. Client UI was refactored into component-oriented boundaries

The client moved from a single large feature file into smaller chat and UI components plus centralized frontend types.

Why:

- better maintainability as the chat surface grows
- easier reuse of icons, message rendering, drawer sections, and composer behavior
- clearer separation between state/orchestration and presentation

Trade-off:

- more files and module boundaries
- small UI tweaks may span multiple files instead of one large component

## Data And State Boundaries

### Backend-managed state

- Gateway socket lifecycle
- pairing/device identity
- active runs
- SSE fanout
- session attachment manifests
- OpenClaw config file writes

### Browser-managed state

- theme preference
- current draft text
- settings drawer open/closed state
- optimistic rendering around the live session stream

## Filesystem Usage

- `openclaw/config/openclaw.json`: editable runtime config
- `openclaw/workspace/`: OpenClaw workspace plus uploaded chat attachments
- `server/state/`: backend runtime identity/token state

These paths are runtime state, not primary application source code.

## What This Architecture Optimizes For

- local bring-up simplicity
- reviewer friendliness
- keeping OpenClaw upstream and unmodified
- a small, understandable backend boundary around a more complex Gateway protocol

## What It Does Not Optimize For

- multi-user auth or tenancy
- production-grade persistence beyond OpenClaw/runtime state
- advanced multimodal transport
- a fully general OpenClaw admin surface
