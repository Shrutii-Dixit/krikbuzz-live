# 🏏 Krikbuzz Live

A real-time, mobile-first cricket match centre with AI: live scoreboard, ball-by-ball feed, over predictions, leaderboard, fan chat and "Ask the match". A deterministic T20 simulator drives the `demo` match and loops forever.

**Live demo:** https://krikbuzz-live-6g30.onrender.com  
**Demo match id:** `demo`

> **Status:** Submission check done on 27 December 2026. Checked boxes are features that work in the code, tests and (where applicable) were verified on the live link. See [ARCHITECTURE.md](ARCHITECTURE.md) for the detailed design, data model, data flows, trade-offs and limits.

## Test logins

| Role | Email | Password |
|---|---|---|
| Fan | demo-fan@krikbuzz.test | demo-fan@krikbuzz |
| Admin | demo-admin@krikbuzz.test | demo-admin@krikbuzz |



## Contents
- [Feature status](#feature-status)
- [Architecture](#architecture)
- [Tech stack](#tech-stack)
- [Getting started](#getting-started)
- [Test logins](#test-logins)
- [Environment variables (`.env.example` reference)](#environment-variables-envexample-reference)
- [API reference](#api-reference)
- [WebSocket protocol](#websocket-protocol)
- [Game rules](#game-rules)
- [AI usage](#ai-usage)
- [Design decisions](#design-decisions)
- [Limitations and known trade-offs](#limitations-and-known-trade-offs)
- [Security](#security)
- [Testing](#testing)
- [Deployment](#deployment)
- [Scaling to 100,000 fans](#scaling-to-100000-fans)
- [AI tools used](#ai-tools-used)

## Feature status

Checked on 27 December 2026 against the code, local tests and the live link.

### Mandatory
- [x] Sign up and log in, with `fan` and `admin` roles enforced on the server
- [x] Every delivery stored with a sequence number, with a correct scorecard
- [x] WebSocket fan-out within 1 second, with replay after reconnect
- [x] Over predictions with locking, scoring and a live leaderboard
- [x] Realtime chat with rate limit and AI moderation
- [x] Grounded AI over commentary (template line at once; AI line when quota allows)
- [x] "Ask the match", answered only from stored data
- [x] Responsive, accessible UI with loading, empty and error states
- [x] Neon free-tier idle pause (simulator, lease renewal and DB queries pause after 5 idle minutes; `/api/health` never touches DB or wakes it)

### Extra
- [ ] AI innings summary with 3 highlights (not built; optional and cut from the final scope)
- [ ] Voice "Ask the match" (not built; cut in the allowed cut order)
- [x] Offline scorecard (PWA)

## Architecture

```mermaid
flowchart LR
  UI[React web client] -- REST --> API[Express API]
  UI <-- WebSocket /ws --> HUB[WebSocket hub]
  SIM[Ball simulator] --> DB[(Postgres / Neon)]
  SIM -- store, then notify --> HUB
  API --> DB
  HUB -- replay after since --> DB
  SIM -. background on over end .-> AI[AI service]
  API --> AI
  AI --> LLM[Groq API]
  AI --> DB
```

The API, WebSocket hub, simulator and built frontend run in one Node process, behind one URL. Full details are in [ARCHITECTURE.md](ARCHITECTURE.md).

- `server/src/index.ts` starts the server, applies the schema, attaches the WebSocket hub and idle controller, and starts the simulator if `SIM_ENABLED=true`.
- `server/src/matches/simulator.ts` bowls one deterministic ball every 2.5 s, commits it to Postgres first and then calls listeners. It holds a short database lease in `simulator_locks` so only one instance writes balls during a Render deploy overlap.
- `server/src/ws/hub.ts` fans out balls, chat, commentary and leaderboard updates. On reconnect with `since`, it buffers live balls, replays stored balls from Postgres, flushes the buffer without duplicates, then goes live.
- `server/src/runtime/idle.ts` pauses the simulator, lease renewal and all database queries after 5 minutes with no WebSocket client and no API request. It releases the lease, drains background commentary work started by the last ball, and closes the Postgres pool so Neon can suspend. The next WebSocket client or match/API request resumes immediately; `/api/health` never touches the database or wakes the simulator. Match state and all contract endpoints stay unchanged.
- `client/src/` is the React/Vite/Tailwind app. Production Express serves `client/dist`, including the generated PWA manifest and service worker.

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | React, Vite, TypeScript, Tailwind CSS, canvas-confetti, vite-plugin-pwa |
| Backend | Node.js 22, Express, ws, TypeScript |
| Database | PostgreSQL (Neon), plain parameterised SQL in `server/src/db/schema.sql` |
| Validation and auth | zod, JWT, bcryptjs |
| AI | Groq API (`GROQ_MODELS` tried in order) with non-AI fallbacks |
| Tests | Vitest, supertest, custom WebSocket load test |
| Hosting | Render web service, Neon Postgres |

## Getting started

You need Node.js 22 or newer, a Postgres database (Neon works), and optionally a Groq API key for the AI features. The server applies `server/src/db/schema.sql` on startup, seeds the admin from env, and creates the `demo` match if missing.

```bash
git clone https://github.com/YOUR_USERNAME/krikbuzz-live.git
cd krikbuzz-live
npm install --include=dev
cp .env.example .env    # fill in DATABASE_URL, JWT_SECRET, etc.; never commit .env
npm run build
npm test
npm start               # production build on http://localhost:3000
```

On Windows PowerShell, copy the example env with `Copy-Item .env.example .env`. The repository contains only `.env.example`, never `.env`; fill the real values in your local `.env` or Render environment variables.

The server applies `schema.sql` on startup, seeds the admin from `ADMIN_EMAIL`/`ADMIN_PASSWORD` when both are set, and creates the `demo` match if missing.

For development with hot reload: `npm run dev` (server on `:3000`, Vite on `:5173` with `/api` and `/ws` proxied to the server).

| Command | What it does |
|---|---|
| `npm run dev` | Starts server and client dev servers |
| `npm run build` | Builds the client (with PWA service worker) and the server |
| `npm start` | Runs the production server from `server/dist` and `client/dist` |
| `npm test` | Runs the Vitest suite |
| `node scripts/loadtest.mjs <url>` | Runs the 50-client WebSocket load and reconnect test |

For local checks against the shared production database, set `SIM_ENABLED=false` in `.env`; the timer stops, while admin `POST /simulate` still works.

## Test logins

Use these accounts for manual/automated checks. Passwords below are **placeholders**: replace them in the submitted copy with the real demo passwords, and never commit real passwords or `.env` to git.

| Role | Email | Password |
|---|---|---|
| Fan | `demo-fan@krikbuzz.test` | `demo-fan@krikbuzz` |
| Admin | `demo-admin@krikbuzz.test` | `demo-admin@krikbuzz` |

- **Fan login:** create `demo-fan@krikbuzz.test` once through signup (`POST /api/auth/signup` or the UI) with the fan password you chose. Signup always creates a `fan`.
- **Admin login:** set `ADMIN_EMAIL=demo-admin@krikbuzz.test` and `ADMIN_PASSWORD=<your admin demo password>` in the server environment. Startup seeds/upserts this account as `admin`.

## Environment variables (`.env.example` reference)

Copy `.env.example` to `.env` and fill the values; never commit `.env`. The example file lists exactly these variables:

| Name | Purpose |
|---|---|
| `DATABASE_URL` | Postgres connection string (required at server start) |
| `JWT_SECRET` | Long random string used to sign tokens (required at server start) |
| `GROQ_API_KEY` | Groq API key; optional, AI features fall back without it |
| `GROQ_MODELS` | Comma-separated Groq model names, tried in order; optional |
| `ADMIN_EMAIL` | Email of the seeded admin; optional, admin seed is skipped if missing |
| `ADMIN_PASSWORD` | Password of the seeded admin; optional |
| `PORT` | Server port (default `3000`) |
| `SIM_ENABLED` | `true` (default) runs the ball timer; `false` disables only the timer |

The idle pause timeout is fixed in code at 5 minutes (`IDLE_PAUSE_AFTER_MS` in `server/src/runtime/idle.ts`); there is no extra env variable for it. Never commit `.env`; only `.env.example` is in the repository.

## Idle pause for Neon free tier

Neon free tier allows 100 CU-hours per month and the live demo must stay available until 31 January. The runtime therefore pauses itself after **5 minutes with no WebSocket client and no API request**:

- The simulator timer stops, lease renewal stops, the `simulator_locks` lease is released, any commentary work started by the last ball is allowed to finish, and the Postgres pool is closed. No database queries run while paused.
- The next WebSocket client or match/API request wakes it immediately: the simulator reacquires the lease and connects lazily to Postgres. Any non-health API request counts as activity.
- `GET /api/health` returns `{"status":"ok"}` without touching the database or waking the simulator.
- The match keeps looping from stored state after resume; all contract endpoints and response shapes are unchanged.

## API reference

Protected routes need `Authorization: Bearer <token>`. GET routes and `/ws` are public. All input is validated with zod and all SQL is parameterised.

| Method and path | Access | Body or query | Returns |
|---|---|---|---|
| `GET /api/health` | Public | | `{ "status": "ok" }` |
| `POST /api/auth/signup` | Public | `{ email, password, name }` | `{ token, user }` (always `fan`; any `role` is ignored) |
| `POST /api/auth/login` | Public | `{ email, password }` | `{ token, user }` |
| `GET /api/matches` | Public | | Match list |
| `GET /api/matches/:id` | Public | | Score, loop, open over, innings scores, `loopBalls`, recent balls, `latestSeq` |
| `GET /api/matches/:id/balls` | Public | `?since=<seq>` | `{ balls: [...] }`, ascending balls after `seq` |
| `POST /api/matches/:id/predictions` | Logged in | `{ innings, over, bucket }` | Saved prediction |
| `GET /api/matches/:id/leaderboard` | Public | | Ranked fans |
| `GET /api/matches/:id/chat` | Public | | `{ messages: [...] }` latest 50 |
| `POST /api/matches/:id/chat` | Logged in | `{ text }` | Saved message |
| `GET /api/matches/:id/commentary` | Public | | `{ commentary: [...] }` latest 20 |
| `POST /api/matches/:id/ask` | Logged in | `{ question }` | `{ answer }` |
| `POST /api/matches/:id/simulate` | Admin | | Bowls one ball |

| Status | Meaning |
|---|---|
| 400 | Invalid input |
| 401 | Missing or invalid token |
| 403 | Role not allowed |
| 404 | Match not found |
| 409 | Over already started or locked, or duplicate prediction |
| 422 | Chat message blocked by moderation (never stored or broadcast) |
| 429 | Rate limit exceeded (chat, Ask, or Groq upstream handled internally) |

## WebSocket protocol

Connect to `/ws?matchId=demo&since=<seq>` (use `wss://` on HTTPS).

- Every delivery is JSON with `"type": "ball"` and an increasing integer `seq` (Postgres `BIGSERIAL`, global across matches/loops/restarts).
- With `since`, stored balls after `seq` are replayed in order, with `"replayed": true`; live balls that arrived during replay are buffered and flushed without duplicates. Without `since`, only live balls are sent.
- Other message types: `"type": "chat"` with `message`, `"type": "commentary"` with `commentary` (same over updates in place from template to AI line), and `"type": "leaderboard"` with `leaderboard`.
- Invalid query parameters close the socket with code `1008`. Heartbeat ping/pong runs every 30 s and slow/overflowing sockets are dropped.

## Game rules

- The `demo` match is a seeded T20 that loops forever: two innings, 20 overs / 10 wickets per innings, one ball every 2.5 s. Every loop starts from the same delivery index and produces the same match; each ball stores its `loop` number.
- Overs are numbered from 1. Wides and no-balls add runs but are not legal balls. Run rate = runs × 6 ÷ legal balls.
- A wide/no-ball at the start of an over does not end the over; the over ends only on a legal sixth ball or when the innings ends.
- Predict the runs in the next over: `0-5`, `6-10` or `11+`. Only the next open over is accepted; it locks when the over starts (409), and there is one prediction per user per match, loop, innings and over (409 duplicate). Scoring: 10 exact, 3 adjacent, 0 otherwise, scored once in the same transaction as the over-ending ball. Unbowled future over predictions score 0 if an innings ends early.
- Chat allows 5 messages per 10 seconds per user (429 on the 6th) and 1–200 characters. Blocked abuse returns 422 and is never stored or broadcast.
- Ask allows 5 questions per 10 seconds per user (429 on the 6th) and 1–300 characters.

## AI usage

**Shared Groq helper (`server/src/ai/groq.ts`).** Model names come only from `GROQ_MODELS` (comma-separated) and the key from `GROQ_API_KEY`. Each model has a 3 s timeout; errors, timeouts, empty content and non-429 HTTP failures move to the next model. On HTTP 429 that model is put on cooldown until its `Retry-After` passes: the helper parses `Retry-After` seconds or date, falls back to Groq's error wording such as `try again in 2m59.952s`, then 60 s. The cooldown map is shared by commentary, Ask and moderation. For `gpt-oss` reasoning models the request sends `reasoning_effort: "low"` and keeps `max_tokens` at 500 so hidden reasoning does not consume the whole budget and leave empty content. Logs include model/status/reason only, never the API key or prompt. Callers always have a non-AI fallback.

**Over commentary (`server/src/commentary/`).** After an over really ends, a template line is computed from stored balls, stored and broadcast immediately. In the background, AI commentary is attempted only when at least one WebSocket client is watching that match (`WsHub.watcherCount`), at most once every 2 minutes, and still at most one LLM call per over (cache + in-flight dedupe). The cache key includes match, loop, innings, over and ball number. AI text is rejected if it is too short/long, matches the template, or contains any number not present in the over/ball stats. Accepted lines replace the cached/broadcast line; every accepted line is logged as `source=template` or `source=llm`. This protects the Groq free quota for judges.

**Ask the match (`server/src/ask/`).** The LLM may only choose one fixed question type from a short list (`score`, `summary`, `run_rate`, `innings_scores`, `boundaries`, `extras`, `balls_left`, `last_over`, `target`) or refuse. Code and SQL compute every number from stored balls of the current loop; the LLM never writes the answer text. Prompt-injection/secret-extraction patterns are refused locally before any LLM call. Unanswerable/off-topic questions return a plain refusal. If the LLM fails or returns an unusable label, local keyword rules pick a type or refuse. Answers are cached per match, question and latest ball `seq`. `last_over` means the last completed over (6 legal balls), ignoring an in-progress over.

**Chat moderation (`server/src/chat/moderation.ts`).** A local word/phrase blocklist runs first, so obvious abuse never reaches the LLM. Otherwise a Groq check asks for `ALLOW` or `BLOCK` with a 3 s timeout, sharing the same 429 cooldown and `reasoning_effort` settings. If the key/models are missing or all models fail/timeout, the non-AI fallback allows the message (the blocklist still applies). Blocked messages return 422 and are not stored or broadcast.

**Admin simulate.** `POST /api/matches/:id/simulate` is admin-only and uses the same single writer/transaction path as the timer, so a manually bowled ball is stored then broadcast like any other ball.

## Design decisions

**No missed balls on reconnect.** The server first buffers live balls for the new socket, then replays stored balls after `since`, then flushes the buffer without duplicates. `seq` never resets, even when the match loops or the server restarts.

**Store, then broadcast.** The simulator writes each ball and its prediction scoring in one transaction before notifying listeners; any ball a fan sees is replayable. A database lease prevents two deploy instances from writing simultaneously.

**No invented numbers.** Code and SQL calculate every statistic. The Ask LLM only identifies a question type and answers are built from templates. Commentary containing a number not in the ball data is rejected; this check cannot catch a wrong name or event. Questions the data cannot answer are refused.

**AI never blocks the feed.** Commentary is fire-and-forget background work; templates arrive first. Each LLM call has a timeout and a fallback. Moderation and Ask are request-scoped with rate limits and local fallbacks.

**Open over is the next over that has not started.** A delivery in over N moves the open target to N + 1, including wide/no-ball first balls, innings transitions and loop ends. Server and client share the same rule and wording.

## Limitations and known trade-offs

- **Groq free limits are small:** about 10 requests/minute and 100 requests/day per model. Commentary LLM is gated on having a watcher and capped at once per 2 minutes; 429s put a model on cooldown. Ask and moderation still use Groq when available and fall back to local logic when quota is exhausted. Commentary only produces AI text occasionally; other overs show the template.
- **No strike rotation:** the simulator keeps the same batter key until a wicket (`BATTERS[Math.min(wickets, ...)]`), so strike does not rotate on odd runs or at over ends. Batter runs/balls and "current batter" in the UI are therefore simplified to the stored batter key.
- **Commentary is per over, not per ball.** It is generated when an over ends and cached for later loops; it is not a live ball-by-ball AI feed.
- **AI checks are limited:** commentary rejects ungrounded numbers but cannot catch an invented name/event; moderation falls back to allowing a message if all models fail/timeout (the local blocklist still applies); Ask refuses unsupported questions rather than guessing.
- **Single-process in-memory state:** chat/Ask rate limits, Ask answer cache, commentary 2-minute throttle and Groq cooldowns live in one Node process and reset on restart; they are not shared across multiple instances (the simulator lease handles writer overlap only). Enough for one Render instance.
- **One demo match:** only the `demo` match is seeded; there is no match creation UI or admin UI for `/simulate` (API only).
- **Offline PWA is scorecard-only:** the service worker caches the last match/leaderboard/chat/commentary responses and `localStorage` saves the last scorecard; live updates and actions still need a network connection.
- **Not built:** AI innings summary with 3 highlights and voice "Ask the match" (both optional/extra and cut).
- **Render free tier sleeps** after 15 minutes without inbound traffic, so the first request may be slow until it wakes; an uptime monitor hitting `/api/health` helps and does not wake the simulator or database.
- **Idle pause trade-off:** after 5 minutes without WebSocket clients or API traffic, the simulator and DB connections pause to protect Neon's 100 CU-hours/month. The first request after that may wait briefly while the simulator lease and Neon connection restart.

## Security

- Passwords are hashed with bcrypt; tokens are JWTs signed with `JWT_SECRET` (7-day expiry).
- Signup always creates a `fan`; any `role` sent by the client is stripped/ignored.
- Roles are checked by server middleware: 401 without a token, 403 wrong role.
- All input is validated with zod; all SQL is parameterised.
- Secrets live only in environment variables; logs never include API keys or prompts.
- Chat/commentary/Ask render as plain text in React (escaped), and obvious prompt-injection/secret-extraction requests are refused locally.
- Request body size is Express's default JSON limit; error middleware hides internal errors as 500.

## Testing

```bash
npm run build
npm test
node scripts/loadtest.mjs https://krikbuzz-live-6g30.onrender.com
```

Current suite: **132 tests in 16 files** (Vitest + supertest), covering health contract, auth/roles, scoring/scorecard, predictions/scoring/leaderboard, WebSocket replay/buffering/dedupe/broadcast/chat/commentary/watcher count, chat validation/rate limit/moderation, Groq retry/cooldown/reasoning settings, commentary grounding/cache/throttle/watcher gating, Ask classification/refusals/cache/last-completed-over/rate limit, idle pause/resume and simulator lease pausing, and client live-score/match-stats/effects-layout/presentation logic.

**Live load test result (owner run on the live link):** 50 WebSocket clients, max delivery delay **628 ms** (under the 1 s target), **0 missing** balls and **0 duplicates**. One earlier run failed with max delay **1576 ms**; its cause was not confirmed. The script checks delivery delay, fan-out spread, missing/duplicate seqs versus REST, and reconnect replay.

## Deployment

1. Create a Neon Postgres database and copy its connection string.
2. On Render, create a web service from this repository (`render.yaml` is included: Node 22, build `npm install --include=dev && npm run build`, start `npm start`, health check `/api/health`).
3. Add the environment variables (`DATABASE_URL`, `JWT_SECRET`, `GROQ_API_KEY`, `GROQ_MODELS`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`; `PORT` is provided by Render).
4. Open `https://krikbuzz-live-6g30.onrender.com/api/health` to confirm `{"status":"ok"}`.
5. The first startup applies the schema, runs idempotent data repairs and seeds the `demo` match/admin.

A free Render service sleeps after 15 minutes without inbound traffic; use an uptime monitor to call `/api/health` regularly.

## Scaling to 100,000 fans

The current design is a single process, which is a demo setup and will not hold 100,000 fans.

| What breaks | Fix |
|---|---|
| One server cannot hold all sockets | Several WebSocket servers behind a load balancer |
| Each server only knows its own sockets | Redis pub/sub |
| Simulator would run once per server | One separate simulator service (the current lease only coordinates instances) |
| Reconnect storms hit the database | Recent-ball cache and random reconnect delay |
| Chat/Ask rate limits and caches are process-local | Shared Redis/store-backed limits, cache and cooldowns |
| Chat fan-out grows very fast | Batching, slow mode and sampling |

## AI usage log (honest)

- **OpenCode with DeepSeek** helped with the application code, tests, and some of the documentation across the phases (server, client, simulator, WebSocket hub, AI integration, PWA, and submission fixes).
- **Claude** helped with planning, architecture/design discussions and debugging. It did not replace the coding workflow; final decisions and verification were by the owner.
- **Groq** is the runtime LLM provider inside the app for over commentary, Ask question classification and chat moderation (model names come from `GROQ_MODELS`); it is not used to write the repository code.
- **Human owner** set the requirements, wrote some codes, ran deploys and the live 50-client load test, and owns final review and submission.

No secrets, API keys, or `.env` contents were given to any assistant or committed to the repository.
