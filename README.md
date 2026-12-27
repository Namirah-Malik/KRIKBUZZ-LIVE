# Krikbuzz Live

Krikbuzz Live is a real-time cricket match companion where fans follow a live ball-by-ball scoreboard, predict runs per over on a live leaderboard, chat with other fans under AI moderation, and ask natural-language questions grounded in match data. A background simulator drives a continuous `"demo"` match so the full real-time pipeline can be observed end-to-end at any time.

---

## Live Demo

- **Frontend (Vercel):** `<https://web-six-mocha-93.vercel.app>`
- **Backend API (Render):** `<https://krikbuzz-live-api-eqxl.onrender.com>`

> **Note:** On Render's free tier, the backend may take up to ~50 seconds to wake on a true cold start if the UptimeRobot keep-alive ping has lapsed.

---

## Tech Stack

- **Backend:** Node.js, Express 4, TypeScript, `ws` (WebSocket server)
- **Database & ORM:** PostgreSQL 16 (Docker locally, Render Managed Postgres in production), Prisma 6
- **Auth & Validation:** `jsonwebtoken` (JWT), `bcryptjs`, `zod`
- **Frontend:** React 19, TypeScript, Vite 8, Tailwind CSS v4 (custom SVG cricket-ball/live-pulse logo and favicon)
- **AI Providers:** Google Gemini (primary) with Groq (fallback) for chat moderation, ball commentary, Ask the Match, and completed innings summaries
- **Testing:** Jest + Supertest (backend), Vitest + React Testing Library + jsdom (frontend)

---

## Architecture Overview

```text
  Browser / Client
     ├── REST (HTTPS) ──────────────────────┐
     └── WebSocket (/ws?matchId=..&since=.) ┼──► Single Node http.Server (PORT)
                                            │      ├── Express routes (/api/*)
                                            │      └── wsServer (per-match subscriber Map)
                                            │
  Demo Simulator (~3s tick) ────────────────┼──► recordAndBroadcastBall()
  Admin POST /api/matches/:id/simulate ─────┘      ├── 1. Prisma $transaction: atomic Match.currentSeq + Ball insert
                                                   ├── 2. Over completion -> scoreCompletedOver() -> Leaderboard
                                                   ├── 3. broadcastBall() to live WS subscribers
                                                   └── 4. Async AI commentary -> Ball update + "commentary" WS patch
```

- **REST + WebSocket on a single HTTP server:** Express and `ws` share one `node:http` server (`http.createServer(app)` + `attachWebSocketServer(server)`) on the same `PORT`. REST handles mutations and initial/on-demand reads (auth, predictions, leaderboard polling, chat posts, Q&A), while WebSockets push low-latency `"ball"`, `"commentary"`, and `"chat"` events without polling.
- **Atomic `currentSeq` counter on `Match`:** Every delivery is assigned a strictly monotonic `seq` inside a Prisma `$transaction` by atomically incrementing `Match.currentSeq`. This guarantees a total ordering of balls per match regardless of whether a delivery comes from the background simulator or the admin `/simulate` endpoint.
- **Subscribe-then-backfill reconnect pattern:** In `wsServer.ts`, a connecting client is registered in the in-memory per-match subscriber `Set` *before* querying the database for `seq > since`. Any live balls broadcast while the backfill query is in flight are queued in the client's `buffer`, then flushed after the replay completes while de-duplicating by `lastSentSeq`. This closes the race window between DB query and subscription.
- **Single-entry-point principle (`recordAndBroadcastBall()`):** Both the demo simulator loop and `POST /api/matches/:id/simulate` call `recordAndBroadcastBall()`. Because every ball flows through one function, sequence numbering, over-completion detection, prediction scoring, live WS broadcast, and async commentary generation cannot diverge.
- **AI grounding & graceful degradation:**
  - **Ask the Match (`POST /api/matches/:id/ask`):** Uses structured query functions in `matchQueryService.ts` (`getTopScorer`, `getTopWicketTaker`, `getCurrentScoreboard`, `getWicketCount`, `getBatsmanRuns`, `getBowlerFigures`) exposed via tool-calling. An ungrounded-rejection guardrail discards any response made without calling a tool. Uses `GEMINI_API_KEY_ASK` (falling back to `GEMINI_API_KEY`) with `GROQ_API_KEY` (`llama-3.3-70b-versatile`) as fallback, returning an honest unavailable message if all providers fail.
  - **Innings Summary (`GET /api/matches/:id/innings/:inningsNumber/summary`):** Automatically triggered when an innings ends (overs limit or 10 wickets) in `deliveryGenerator.ts`, using the same tool-grounded Gemini -> Groq chain and falling back to a deterministic template (`buildTemplateInningsSummary()`) if both AI providers fail. Persisted in `InningsSummary` and displayed unobtrusively on page load and live innings transitions via `InningsSummaryCard`.
  - **Chat moderation & commentary:** Moderation fails **open** (allows the message if the AI provider times out or errors) so AI outages never block fan chat. Ball commentary runs asynchronously *after* `recordBall()` commits and broadcasts, falling back to deterministic `templateCommentary()` if the AI call fails or exceeds its timeout.

For a deeper architectural walkthrough, see [ARCHITECTURE.md](./ARCHITECTURE.md).

---

## Running Locally

### Prerequisites

- Node.js (v20+ recommended) and npm
- Docker Desktop (for local PostgreSQL 16)

### 1. Start PostgreSQL

From the repository root:

```bash
docker compose up -d
```

This starts a Postgres 16 container on `localhost:5432` with user/password/database `krikbuzz`.

### 2. Configure Backend Environment

Create `server/.env` from `server/.env.example`:

```bash
cp server/.env.example server/.env
```

Default `server/.env.example` variables:

- `PORT=4000`
- `DATABASE_URL=postgresql://krikbuzz:krikbuzz@localhost:5432/krikbuzz`
- `GEMINI_API_KEY=your_key_here` (optional for local dev; moderation fails open and commentary falls back to templates when unset)
- `GEMINI_API_KEY_ASK=your_key_here` (optional; separates Ask the Match & innings summary quota from continuous commentary)
- `GROQ_API_KEY=your_key_here` (optional fallback)
- `JWT_SECRET=replace_with_a_long_random_string`
- `JWT_EXPIRES_IN=7d`
- `CORS_ORIGIN=http://localhost:5173`

### 3. Install Dependencies, Migrate, and Seed the Demo Match

```bash
cd server
npm install
npx prisma migrate deploy
npx prisma db seed
npm run dev
```

The backend listens on `http://localhost:4000` and automatically starts the background `"demo"` match simulator (when `NODE_ENV !== "test"`).

### 4. Start the Frontend

In a separate terminal:

```bash
cd web
npm install
npm run dev
```

Open `http://localhost:5173`. By default, `web` targets `http://localhost:4000` and `ws://localhost:4000` (configurable via `VITE_API_URL` and `VITE_WS_URL`).

---

## Running Tests

### Backend (`server/`)

Requires local PostgreSQL running on `localhost:5432`:

```bash
cd server
npm test
```

Latest observed run (`jest`): **15 of 16 test suites passed (125 of 126 tests passed)**. The 1 failing test in `src/routes/matches.test.ts` was a `Unique constraint failed on (matchId, seq)` collision against pre-existing `demo` match rows in the local dev database.

### Frontend (`web/`)

```bash
cd web
npm test
```

Latest observed run (`vitest run`): **12 of 12 test files passed (55 of 55 tests passed)**.

### Production WebSocket Load Test (Manual, Real Production Only)

`server/scripts/loadTest.ts` is a standalone script (excluded from `npm test` and CI) that opens 50 concurrent WebSocket connections against the live Render deployment, measures live broadcast spread, and tests 10-client reconnect replay under load:

```bash
cd server
npx tsx scripts/loadTest.ts https://krikbuzz-live-api-eqxl.onrender.com
```

Latest observed run against production: **50/50** concurrent WebSocket clients connected, max broadcast spread of **77.3 ms** across 6 live balls (target: `< 1000 ms`), and **10/10** reconnected clients recovered missed balls (`seq` `1903`–`1906`) with zero gaps or duplicates after a 5-second disconnect.

---

## Deployment

See [DEPLOY.md](./DEPLOY.md) for Render Blueprint (`render.yaml`), Vercel frontend setup, free-tier migration caveats, and the required UptimeRobot keep-alive configuration.

---

## API Contract

### REST Endpoints

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | Health check (`{"status":"ok"}`) |
| `POST` | `/api/auth/signup` | Public | Create `FAN` account (`{ email, password, name }` -> `201 { token, user }`) |
| `POST` | `/api/auth/login` | Public | Authenticate user (`{ email, password }` -> `200 { token, user }`) |
| `GET` | `/api/matches` | Public | List matches with computed `scoreboard` |
| `GET` | `/api/matches/:id/balls?since=<seq>` | Public | Return `{ balls }` with `seq > since` ordered ascending |
| `POST` | `/api/matches/:id/simulate` | `ADMIN` | Generate, record, and broadcast one delivery |
| `POST` | `/api/matches/:id/predictions` | Auth | Submit over bucket prediction (`{ innings, over, bucket: "0-5" \| "6-10" \| "11+" }`) |
| `GET` | `/api/matches/:id/leaderboard` | Public | Return ranked `{ leaderboard }` for the match |
| `POST` | `/api/matches/:id/chat` | Auth | Post moderated chat message (rate-limited: 5 msgs / 10s per user) |
| `POST` | `/api/matches/:id/ask` | Auth | Ask natural-language question grounded in DB match stats (`{ answer }`) |
| `GET` | `/api/matches/:id/innings/:inningsNumber/summary` | Public | Return `{ summary, innings, createdAt }` for a completed innings (`404` if not yet available) |

### WebSocket Protocol

Connect to `/ws?matchId=<id>&since=<seq>` (defaults `since` to `0`). Server pushes JSON frames:

- `{"type": "ball", "seq": number, "innings": number, "overNumber": number, "ballInOver": number, "batsman": string, "bowler": string, "runsBatter": number, "extrasType": string, "extrasRuns": number, "isLegal": boolean, "isWicket": boolean, "wicketType": string | null, "commentary": string | null}`
- `{"type": "commentary", "seq": number, "commentary": string}` (async patch after ball broadcast)
- `{"type": "chat", "id": string, "matchId": string, "userId": string, "userName": string, "text": string, "createdAt": string}` (only unblocked messages)

---

## Known Limitations & Deliberate Scope Decisions

- **Single-process in-memory state (no Redis):** Both the WebSocket subscriber `Map` (`wsServer.ts`) and the chat sliding-window rate limiter (`rateLimiter.ts`, 5 messages per 10 seconds per `userId`) live in process memory. This is intentional for a single-instance deployment targeting 50+ concurrent connections; horizontal scaling would require Redis pub/sub and a shared rate-limit store.
- **Free-tier AI quota & graceful fallbacks:** Under sustained load or provider rate limits, Ask the Match returns an explicit unavailable response rather than fabricating stats, ball commentary falls back to deterministic `templateCommentary()`, and chat moderation fails open.
- **Continuous innings without a 2-innings hard stop:** By design, the `"demo"` simulator increments `innings` indefinitely as overs complete rather than terminating the match after 2 innings, keeping the live demo active continuously.
- **No chat reconnect history replay:** Missed balls are replayed via `since=<seq>`, whereas chat is live-only from the moment a client connects (matching the contract scope).
- **No `bufferedAmount` slow-client eviction:** `ws.send()` is non-blocking so one slow socket does not stall other subscribers, though an indefinitely stalled client is not yet force-closed based on `ws.bufferedAmount`.

---

## AI Usage

- **Planning & Review:** Claude was used for architecture design, milestone specification, and code review.
- **Implementation:** Antigravity (an AI coding agent) generated the backend, frontend, and test implementations from those specifications.
- **Live Verification:** Key behaviors were personally verified end-to-end against live services, including killing and restarting the backend mid-match to verify WebSocket reconnect replay, testing AI chat moderation against the live Gemini API with real clean and abusive messages, and running the 50-client WebSocket load test (`server/scripts/loadTest.ts`) against the deployed Render production URL.
