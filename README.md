# ClawChat

ClawChat is a small chat UI and backend bridge built on top of the official OpenClaw Gateway.

It uses:

- OpenClaw from the official Docker image
- a backend that owns Gateway pairing, auth, history, abort, and SSE fanout
- a frontend chat UI that talks only to the backend

## Stack

- `openclaw-gateway`: official OpenClaw image
- `server`: Node/TypeScript backend that speaks the Gateway protocol
- `client`: static frontend served by nginx and proxied to the backend

## Requirements

- Docker with Compose
- an Anthropic API key

## Setup

1. Copy the env file:

```bash
cp .env.example .env
```

2. Set the required values in `.env`:

```env
OPENCLAW_GATEWAY_TOKEN=your-random-shared-secret
ANTHROPIC_API_KEY=your-anthropic-api-key
```

Generate the gateway token with:

```bash
openssl rand -hex 32
```

## Run

Start the full stack:

```bash
docker compose up --build
```

App URLs:

- Chat app: `http://localhost:4173`
- Backend health: `http://localhost:3001/healthz`
- Gateway health: `http://localhost:18789/healthz`

## First-Time Pairing

The backend uses a persisted device identity in `server/state`. On first connect, OpenClaw may require device approval.

If the server logs show pairing is required, approve the pending request:

```bash
docker compose exec -T openclaw-gateway node dist/index.js devices list --json
docker compose exec -T openclaw-gateway node dist/index.js devices approve <requestId>
```

After approval, the backend reconnects and reuses the saved device token on later restarts.

## Verify Streaming

1. Open `http://localhost:4173`
2. Send a message
3. Confirm the assistant streams text continuously and finishes with `complete`

Useful checks:

```bash
docker compose logs -f server
curl http://127.0.0.1:3001/healthz
```

## Day 4 Features

- Reload correctness: transcript history is reloaded from `chat.history`
- Stop control: active runs can be stopped through `chat.abort`
- Debugging logs: recent per-run inbound Gateway frames are kept in memory with secret redaction

Example run-log request:

```bash
curl "http://127.0.0.1:3001/api/chat/runs/<real-run-id>/logs?limit=10"
```

## Development

If you want the frontend dev server instead of the Dockerized nginx frontend:

```bash
docker compose up --build -d openclaw-gateway server
npm --prefix client run dev
```

The Vite dev server runs on `http://localhost:5173`.

## Architecture Decisions

- Backend owns Gateway auth:
  browser clients never hold Gateway tokens, device identity, or pairing state
- SSE to the browser:
  the browser gets a simple streaming transport without speaking the raw Gateway protocol
- OpenClaw is the source of truth for history:
  reload uses `chat.history` instead of custom persistence in the app
- `runId` maps live execution and `sessionKey` maps transcript scope:
  the backend aggregates deltas by `runId` and publishes them into the browser session stream
- Official OpenClaw image, not a local fork:
  this keeps the repo focused on the assessment app rather than re-implementing or vendoring OpenClaw

## Troubleshooting

- If the app stays disconnected, inspect `docker compose logs -f server`
- If messages do not stream, verify `ANTHROPIC_API_KEY` is set in `.env`
- If pairing is required again, approve the device request from the Gateway container
- If run logs are empty, use a real `runId` from a run created after the current backend start
