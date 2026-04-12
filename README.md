# PinPredict Trading UI

Real-time trading dashboard built with Next.js App Router, a custom Node WebSocket server, AG Grid Community, and an in-memory simulation engine seeded from `fixtures.json` and `orders.json`.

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

Run the app locally:

```bash
npm run dev
```

The dashboard starts on `http://localhost:3000`.

## Scripts

- `npm run dev` starts the custom Node server plus Next.js
- `npm run build` creates a production build
- `npm run start` runs the production server
- `npm run lint` runs ESLint
- `npm test` runs the test suite

## How It Works

- `fixtures.json` and `orders.json` are loaded once into a singleton trading engine.
- The engine exposes `GET /api/bootstrap` for the initial snapshot.
- The UI connects to `/ws` for batched live order deltas and fixture/feed state changes.
- `POST /api/fixtures/[fixtureId]/command` accepts `suspend` and `resume`.
- `POST /api/feed-mode` switches the simulator between `paused`, `normal`, and `burst`.

## Design Notes

- The provided order file is treated as a seed snapshot, so the backend synthesizes new order lifecycles in memory.
- The sidebar and status shell subscribe to coarse summary state, while AG Grid receives imperative row-level updates to avoid React churn during bursts.
- `suspend` immediately cancels active resting orders for the selected fixture and pauses quote generation.
- `resume` restarts quote generation and seeds a visible wave of fresh orders so traders can verify the command effect immediately.
