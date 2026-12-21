# Cloud Chess Room

A real-time online chess app with shareable multiplayer rooms, built-in single-player AI, and multilingual SEO-ready pages.

## Features

- Shareable multiplayer rooms over WebSocket + Durable Objects (random room IDs)
- Single-player mode with difficulty levels
- Medium and Hard use the independent TS search by default. Open `?aiKernel=default` for legacy search or `?aiKernel=independent` to switch back. The browser remembers the choice when storage is available.
- Fixed Stockfish presets combine skill and per-move search budgets. Expert uses 15/20 and 3.2 s, Grand Master uses 18/20 and 8 s, and WCD uses 20/20 and 15 s. These are engine settings without an Elo calibration.
- Custom allows skill 0–20 and 0.2–60 s per move. Only this mode reads and writes custom preferences.
- Touch controls support tap or drag, off-board cancellation, optional vibration on supported devices, landscape side controls and focus mode.
- In-app language switching (`en`, `zh`, `fr`, `es`, `ja`)
- PWA support (manifest + service worker + install prompt)
- Localized SEO entry pages and localized privacy pages
- Cloudflare Worker routing for app pages and realtime endpoints

## Tech Stack

- Frontend: React 19 + Vite + Tailwind CSS 4
- Chess engine/rules: `chess.js`
- Expert AI backend: `stockfish.wasm` (default for `expert` difficulty)
- Realtime/backend: Cloudflare Workers + Durable Objects + WebSocket
- Tests: Node test runner (`node --test`) + TypeScript checks

## Project Structure

- `src/`: React app and client logic
- `worker/`: Cloudflare Worker and Durable Object service
- `tests/client/`: frontend and config tests
- `tests/worker/`: worker routing and protocol tests
- `public/`: static assets, sitemap, robots, privacy pages
- `docs/`: migration and realtime protocol docs

## Prerequisites

- Node.js (LTS recommended)
- npm
- Cloudflare account (only required for deployment)

## Local Development

1. Install dependencies:
   ```bash
   npm install
   ```
2. Start app locally:
   ```bash
   npm run dev
   ```

The default dev flow runs Vite locally.

## Environment Variables

Copy `.env.example` to your local env file if needed and set values for your environment.

Optional realtime runtime config:

- `VITE_REALTIME_WS_URL`
- `VITE_REALTIME_WS_PATHS` (default: `/ws,/api/ws`)
- `VITE_REALTIME_MAX_RECONNECT_ATTEMPTS` (default: `8`)
- `VITE_RTC_ICE_SERVERS` (JSON array; include TURN for production, using only short-lived browser-safe credentials)

Worker security configuration:

- `ALLOWED_ORIGINS`: comma-separated browser origins allowed to open room WebSockets. If omitted, same-origin WebSockets are allowed. Configure this as a Worker variable, never as a `VITE_*` value.

## Commands

- `npm run dev`: start local app
- `npm run build`: production build
- `npm run preview`: preview built app
- `npm run test`: run test suite
- `npm run lint`: TypeScript type-check (`tsc --noEmit`)
- `npm run worker:dev`: run Cloudflare Worker locally with development WebSocket origins enabled
- `npm run worker:typegen`: generate Worker types
- `npm run worker:deploy`: build and deploy Worker

## Cloudflare Deployment

Worker config is in `wrangler.toml`:

- Worker entry: `worker/src/index.ts`
- Durable Object: `RoomDurableObject`
- Static assets binding: `ASSETS` -> `./dist`

Set `ALLOWED_ORIGINS` to the deployed app origin before production use. Generated room IDs are 10 characters; shorter custom IDs are rejected to keep room IDs difficult to guess. Rooms also enforce per-room connection and per-session message limits.

Typical deployment flow:

```bash
npm run build
npm run worker:deploy
```

## SEO and Localization

Localized app entry routes:

- `/`
- `/zh/`
- `/fr/`
- `/es/`
- `/ja/`

Localized privacy routes:

- `/privacy/`
- `/zh/privacy/`
- `/fr/privacy/`
- `/es/privacy/`
- `/ja/privacy/`

Sitemap and robots:

- `public/sitemap.xml`
- `public/robots.txt`

## Privacy Contact

For privacy-related requests, contact:

- `contact@orangely.xyz`

## AI Backend Notes

- The app uses the built-in TypeScript engine for `easy/medium/hard`, and defaults to `stockfish.wasm` for `expert`, `grandmaster`, `wcd` and `custom` (see `STOCKFISH_LEVELS` in `src/utils/aiWorkerPolicy.ts`).
- When a `stockfish.wasm` init/search attempt fails, the worker automatically falls back to the TypeScript engine.
- Worker telemetry events may include backend, timeout, and fallback diagnostics; they are technical signals and do not include chat/audio/video payloads.

## Docs

- `docs/cloudflare-worker-plan.md`
- `docs/cloudflare-realtime-protocol.md`
