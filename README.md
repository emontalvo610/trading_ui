# PinPredict Trading UI

Real-time trading dashboard built with Next.js App Router, a custom Node WebSocket server, AG Grid Community, and an in-memory simulation engine seeded from `fixtures.json` and `orders.json`.

## What This App Does

- Streams live simulated order flow into two workspaces: `Fixture Orders` (single fixture history) and `All Active` (cross-fixture resting exposure).
- Lets users suspend/resume quoting per fixture.
- Lets users switch global feed mode (`paused`, `normal`, `burst`).
- Uses snapshot + stream recovery: bootstrap from REST, then continue with replay-capable WebSocket deltas.

## Stack

- Next.js App Router
- TypeScript
- Tailwind CSS
- AG Grid Community
- Zustand
- Native WebSocket server via `ws`
- Vitest + Testing Library

## Getting Started

Install dependencies:

```bash
npm install
```

Run locally:

```bash
npm run dev
```

Dashboard URL: `http://localhost:3000`

Optional host/port override:

```bash
HOST=127.0.0.1 PORT=3001 npm run dev
```

## Scripts

- `npm run dev`: starts the custom Node server (`server.ts`) and Next.js.
- `npm run build`: creates a production build.
- `npm run start`: runs the production server.
- `npm run lint`: runs ESLint.
- `npm test`: runs Vitest.

## Testing Note

- The current Vitest suite contains legacy tests that still target removed bootstrap APIs and pre-refactor client/engine signatures.
- Expect failures until those tests are updated to the current API surface.

## Runtime Model

- Seed files (`fixtures.json`, `orders.json`) are loaded once at server start.
- The trading engine mutates state in memory only.
- Restarting the server resets simulation state back to seed data.
- Tick interval is `50ms`.
- `paused`: no new orders or status transitions.
- `normal`: low-rate generation and transitions.
- `burst`: high-rate generation and transitions for stress testing.

## HTTP API

`GET /api/events?scope=all`
- Returns fixture summaries plus stream metadata (`seq`, `serverUnixMs`, `feedMode`).

`GET /api/orders?active=true`
- Returns active orders snapshot plus `seq` and `serverUnixMs`.
- Any value other than `active=true` returns `400`.

`GET /api/fixtures/:fixtureId/orders`
- Returns all tracked orders for one fixture.
- Returns `404` for unknown fixture IDs.

`POST /api/fixtures/:fixtureId/command`
- Body: `{ "command": "suspend" | "resume" }`
- `suspend` cancels active orders for that fixture and pauses quoting.
- `resume` resumes quoting and seeds fresh orders.

`POST /api/feed-mode`
- Body: `{ "feedMode": "paused" | "normal" | "burst" }`
- Updates global simulator feed mode.

## WebSocket (`/ws`)

Client subscribes with:

```json
{
  "type": "subscribe",
  "clientSeq": -1,
  "selectedFixtureId": "fixture-123",
  "includeActiveWorkspace": true
}
```

Notes:

- Set `clientSeq: -1` on first connection.
- Reconnect with last seen sequence to request replay.
- `selectedFixtureId` controls fixture-specific order deltas.
- `includeActiveWorkspace` controls all-active deltas.

Server messages:

- `hello`
- `fixture_delta`
- `workspace_active_delta`
- `fixture_orders_delta`
- `feed_mode_delta`
- `burst_info`
- `resync_required`

Replay behavior:

- Server keeps a per-channel replay window (`6000` messages).
- If requested `clientSeq` is too old, server sends `resync_required`.
- Client should refetch REST snapshots and re-subscribe from latest sequence.

## URL Parameters

- `view=active|fixture`
- `fixture=<fixtureId>` when `view=fixture`

Example:

`/?view=fixture&fixture=fixture-123`

## Key Files

- `server.ts`: Next.js + WebSocket server entrypoint.
- `src/lib/server/trading-engine.ts`: simulation engine and delta publishing.
- `src/lib/client/trading-client.ts`: client-side snapshot model and batch apply logic.
- `src/components/dashboard-shell.tsx`: socket lifecycle, resync logic, and UI wiring.
