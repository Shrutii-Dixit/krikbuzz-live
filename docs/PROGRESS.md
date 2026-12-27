# Krikbuzz Live: Progress

Updated after each phase. Tick README boxes only for features verified on the live link.

## Phase 1: Skeleton and first deploy

Status: done locally; live deploy pending (owner).

### Done
- npm workspaces for `server` and `client`.
- Express server with `GET /api/health` returning `{"status":"ok"}`.
- Production static serving of the built React placeholder page from `client/dist`, one URL for UI and API.
- Environment parsing with zod in `server/src/config/env.ts`; all variables optional for now except `PORT` (default 3000).
- `.env.example` lists all required variables.
- `render.yaml` with build command `npm install --include=dev && npm run build`, start command `npm start`, health check `/api/health`, Node 22.
- Vitest + supertest health contract test.
- Dependencies updated for security: zod 4, vitest 5, vite 6.4.6 (no critical, high or moderate audit findings).
- `.gitignore` excludes `.env`, `node_modules`, `dist`, `*.tsbuildinfo` and coverage.

### Pending
- Owner creates `.env` locally (never commit it).
- Owner pushes the repo, creates Neon Postgres (needed from Phase 2), deploys on Render and confirms `/api/health` on the live URL.

### How to test locally
```bash
npm install --include=dev
npm run build
npm test
npm start
# open http://localhost:3000/api/health -> {"status":"ok"}
# open http://localhost:3000/ -> placeholder page
npm audit
```

### Notes
- Do not commit or push from the agent; the owner does that.
- Never commit `.env`.

## Phase 2: Auth, database, simulator, scorecard

Status: done locally against the real database; live deploy pending (owner).

### Done
- `server/src/db/schema.sql` with `users`, `matches`, `balls`, `predictions`, `chat_messages`, `commentary_cache`; applied on startup by `server/src/db/index.ts` using plain SQL.
- Root `.env` is loaded explicitly from `server/src/config/env.ts`, so it works from any workspace working directory.
- `POST /api/auth/signup` and `POST /api/auth/login`: zod validation, bcryptjs password hashing, JWT (`{ token, user }`), signup always creates a `fan` and ignores any `role` field.
- `requireAuth` (401) and `requireAdmin` (403) middleware; admin user is seeded/updated from `ADMIN_EMAIL` and `ADMIN_PASSWORD` on startup.
- Seeded looping T20 simulator for match `demo`: one ball every 2.5 s, two innings, 20 overs / 10 wickets, deterministic per loop, stores `loop` on every ball. `seq` is a Postgres `BIGSERIAL`, so it keeps increasing across loops and restarts.
- `GET /api/matches`, `GET /api/matches/:id` (loop, innings, score, run rate, open over), `GET /api/matches/:id/balls?since=<seq>` (ascending balls after seq).
- `POST /api/matches/:id/simulate` is admin-only and bowls one ball through the same serialized writer as the timer.
- Pure `computeScore` in `server/src/matches/score.ts`: wides/no-balls add runs but not legal balls; run rate = runs * 6 / legal balls; wickets and over changes tracked.
- Tests: `score.test.ts` (wides, no-balls, wickets, over change), `auth.test.ts` (signup/login, role ignored, duplicate, bad credentials), `roles.test.ts` (401 no/invalid token, 403 fan, 200 admin). Health contract test still passes.
- Added `@types/bcryptjs` dev dependency.

### Pending
- Owner deploys Phase 2 to Render and ticks README feature boxes only after verifying on the live link.
- WebSocket live broadcast is built in Phase 3 below.

### How to test locally
```bash
npm install --include=dev
npm run build
npm test
npm start
# in another terminal:
# curl http://localhost:3000/api/matches
# curl http://localhost:3000/api/matches/demo
# curl http://localhost:3000/api/matches/demo/balls?since=0
# wait 3 seconds and repeat: seq and count should grow
```

### Verified locally
- `npm run build` passed.
- `npm test` passed (15 tests).
- Production server started against the PostgreSQL database in root `.env`: schema applied, demo match seeded, balls stored and returned by the API, `seq` increasing, signup/login worked, fan simulate returned 403, admin login + simulate returned 200 with a new ball.
- `npm audit`: 0 vulnerabilities.

## Phase 3: WebSocket, reconnect, load test

Status: done locally; live link load test pending (owner).

### Done
- `server/src/ws/hub.ts`: WebSocket server on `/ws?matchId=<id>&since=<seq>` using the same HTTP server. Validates query with zod (bad/missing params close with 1008).
- Reconnect flow: without `since` the socket is live only. With `since` it buffers live balls while loading `balls` with `seq > since` ascending from Postgres, sends replay, flushes buffered balls above the last sent seq (no gaps/duplicates), then goes live.
- Every ball message is `{"type":"ball", ...ball}` with increasing integer `seq`. Heartbeat ping/pong runs every 30 s; sockets that miss a pong or have more than 1 MB buffered are terminated.
- `server/src/matches/simulator.ts`: after a ball commits, `notifyBall` calls hub listeners (store first, then broadcast). Both the timer and `POST /api/matches/:id/simulate` use this same path.
- Single-writer safeguard: `SIM_ENABLED` env in `server/src/config/env.ts` (default `true`, `false` disables only the timer; admin simulate still works). Added `simulator_locks` table in `server/src/db/schema.sql`; the simulator holds a short database lease, renews it before every ball, retries every 3 s if another instance owns it, and releases it on shutdown. A table lease was used instead of a session advisory lock because Neon's pooled connection URL (`-pooler`/PgBouncer) does not keep session advisory locks on the same backend reliably.
- `server/src/index.ts`: creates the HTTP server, attaches the WebSocket hub, starts the simulator conditionally, and releases lease/hub/pool on SIGINT/SIGTERM.
- `GET /api/matches/:id` now also returns `recentBalls` (latest 20, ascending) and `latestSeq` so the client can render the scorecard immediately and connect with `since=<latestSeq>`. Score, recent balls and `latestSeq` are read in one repeatable-read snapshot so a ball arriving mid-request cannot make the score and cursor disagree.
- Client (mobile-first, Tailwind): `client/src/hooks/useLiveMatch.ts`, `client/src/lib/liveScore.ts`, `client/src/lib/types.ts`, `client/src/components/Scoreboard.tsx`, `BallFeed.tsx`, `ConnectionBadge.tsx`, `client/src/pages/HomePage.tsx`.
  - Live scoreboard and reverse-chronological ball feed update from WebSocket balls; initial score/balls from REST.
  - Connection badge shows Loading, Connecting, Live, Reconnecting, Offline; loading skeleton, empty feed state, and error state with retry.
  - Auto reconnect with exponential backoff (1 s, 2 s, 4 s, 8 s, capped 15 s) reuses the last received `seq` so the server replays missed balls. No gap check based on `seq + 1` because `seq` is global across matches.
  - Vite dev server proxies `/ws` to `localhost:3000`.
- `scripts/loadtest.mjs`: connects 50 clients to a given URL, reports delivery delay (avg/p95/max and count over 1 s), fan-out spread, missing seqs versus REST `GET /balls` (works even when another match interleaves global `seq`), duplicates, and runs one disconnect/reconnect replay test. Optional env overrides: `LOADTEST_CLIENTS`, `LOADTEST_SECONDS`, `LOADTEST_MAX_DELAY_MS`, `LOADTEST_MATCH_ID`.
- `server/test/ws.test.ts`: tests replay + live buffering + duplicate removal, no-`since` live only, and invalid query close codes. Total test suite: 18 tests in 5 files.
- `.env.example` includes `SIM_ENABLED=true`.
- `server/src/matches/simulator.ts` now stores `created_at` from the app server clock (not DB clock) so client/loadtest delay measurements are not skewed by DB clock drift.

### Pending
- Owner deploys Phase 3 on Render, tests the live link UI and runs `node scripts/loadtest.mjs https://your-live-url`; tick README boxes only after live verification.
- Owner changes `.env` locally to `SIM_ENABLED=false` when testing against the shared production database (already done for these local checks; never commit `.env`).
- Note: deploy overlap safety only coordinates instances running this Phase 3 code; the older Phase 2 deployment does not hold the lease. Once Phase 3 is deployed, future rolling overlaps are covered.

### How to test locally
```bash
npm install --include=dev
npm run build
npm test
npm run dev
# open http://localhost:5173 (Vite proxies /api and /ws to :3000)
# or production: npm start -> open http://localhost:3000
# load test against the running server:
node scripts/loadtest.mjs http://localhost:3000
# load test against live deploy:
node scripts/loadtest.mjs https://your-app.onrender.com
```
Use `SIM_ENABLED=false` in `.env` for local UI/API checks when sharing the production database (admin simulate still bowls a ball).

### Verified locally
- `npm run build` passed.
- `npm test` passed (18 tests, 5 files).
- `npm audit --omit=dev`: 0 vulnerabilities.
- Load test (local server `SIM_ENABLED=false`, temp match fed via admin simulate every 2.5 s, 50 clients, 12 s): 3 match balls (global seq 305..310), delay avg 222 ms / p95 261 ms / max 262 ms (0 over 1 s), max fan-out spread 24 ms, missing seqs per-client 0 and global 0, duplicates 0, reconnect missed 1 ball and replayed 1 with 0 duplicates, `RESULT: PASS`.
- Restart resume (temporary match, simulator process stopped and restarted after 1 s): first run stored 4 balls (last seq 409), second run continued to 8 balls (last seq 421), seq strictly increasing, new deliveries continued at `1.5`, `1.6`, `2.1`, `2.2` without resetting.
- Lease/single-writer probe with two concurrent simulator processes on a temporary match: first logged `lease acquired`, second logged `waiting for another instance to release the lease`; after the first stopped, the second acquired the lease and continued; ball timestamps showed no overlapping writer periods. Temporary matches cleaned up.
- Production server smoke test with `SIM_ENABLED=false`: `/api/health` 200, `/` served the built client, WebSocket replay after `since` returned `ball:467, ball:468` in order, shutdown clean. No server processes left running.

## Phase 4: Predictions and leaderboard

Status: done locally against the real database; live deploy pending (owner).

### Done
- Open over definition fixed everywhere: open over is the next over that has not started. Before any delivery it is the current over; once any delivery (including a wide or no-ball) of over N is stored, open = N + 1. During the last over of innings 1, open = innings 2 over 1; after innings 2 ends, open = next loop innings 1 over 1.
  - `server/src/matches/score.ts`: `computeScore` tracks whether the current over has started; `getMatchProgress` derives the open target including innings/loop changes at start, mid-over and innings end.
  - `GET /api/matches/:id` returns `openOver`, `openInnings`, `score.openOver` and `nextOver` from this logic.
  - Prediction locking uses the same `getMatchProgress` target.
  - Live client (`client/src/lib/liveScore.ts`) mirrors the same rule from each incoming WebSocket ball.
- `POST /api/matches/:id/predictions` (Bearer auth): zod validation for `{ innings, over, bucket }` (`0-5`, `6-10`, `11+`). Only the next open over is accepted; locks the match row while validating/inserting so a ball cannot start the over mid-request; wrong/started over returns 409; duplicate prediction returns 409 via the unique constraint `(user_id, match_id, loop, innings, over_number)`.
- Scoring runs in the same database transaction as the ball that ends an over (and at innings end for an all-out): over runs include all deliveries and extras, 10 points for exact bucket, 3 for adjacent, 0 otherwise; only rows with `score IS NULL` are updated, so scoring happens once and is safe across restarts. Unbowled future-over predictions are set to 0 when an innings ends early.
- `GET /api/matches/:id/leaderboard` returns ranked fans (`rank`, `userId`, `name`, `score`, `predictions`, `scored`), public.
- WebSocket hub reuses the existing ball broadcast path and pushes `{ "type": "leaderboard", "matchId": "...", "leaderboard": [...] }` after over-end scoring, without changing ball replay/dedupe semantics.
- Client Phase 4 UI: signup/login/logout (`useAuth`, `AuthPanel`), prediction panel with open/locked/submitted states and 409 handling, leaderboard updated from REST and WebSocket messages, auth/session in `localStorage`.
- Ball feed notation fixed: `formatCricketDelivery(over, ball)` shows cricket notation like `12.5` for stored 1-based over 13, ball 5 (and `19.6`, `0.1`), so it matches the scoreboard. Stored over numbers stay 1-based.
- Tests: `server/test/score.test.ts` (start of over, mid over, wide/no-ball starts over, over 13 -> open 14, last over innings 1 -> innings 2 over 1, innings end/loop), `server/test/predictions.test.ts` (bucket/points rules, 401/400/404, locked over 409, duplicate 409, wide locks over, last-over transition, API openOver, leaderboard, real simulator transaction flow with fake DB for exact/adjacent/zero, extras, all-out), `client/src/lib/liveScore.test.ts` (feed notation and live open-over updates), `server/test/ws.test.ts` (leaderboard broadcast). Total: 47 tests in 7 files.

### Pending
- Owner deploys Phase 4 to Render, verifies predictions, leaderboard, WebSocket leaderboard updates and the two UI fixes on the live link, then ticks the matching README boxes.

### How to test locally
```bash
npm install --include=dev
npm run build
npm test
npm run dev
# open http://localhost:5173
# sign up, predict the open over, check lock/duplicate states, watch leaderboard update when an over ends
# ball feed should show 12.5 for over 13's 5th ball, scoreboard 12.5, open over 14
```
For API checks: `POST /api/auth/signup`, then `POST /api/matches/demo/predictions` with `Authorization: Bearer <token>` and `{ "innings": 1, "over": <next open over>, "bucket": "0-5" }`; a second prediction for the same over or a started over returns 409. Use `SIM_ENABLED=false` when testing against the shared production database (admin simulate still bowls balls).

### Verified locally
- `npm run build` passed.
- `npm test` passed: 47 tests in 7 files.
- `npm audit --omit=dev`: 0 vulnerabilities.
- Real-database smoke test with temporary match and temporary users (all cleaned up afterwards): initial `openOver=1`; after one ball score `0.1` and `nextOver` was innings 1 over 2; duplicate prediction returned 409; predicting the started over returned 409; next-over predictions stored; over 1 actual 7 runs scored predicted `0-5` as 3; over 2 actual 4 runs including a wide scored predicted `0-5` as 10 (exact) and `11+` as 0, leaderboard ranked 13 and 0; real `balls` response contained the wide in over 2. Temporary match/users removed and no servers left running.

## Phase 5: Chat, rate limit, moderation

Status: done locally; live deploy and live verification pending (owner).

### Done
- `POST /api/matches/:id/chat` (`server/src/chat/routes.ts`): requires Bearer auth (401 without token or bad token), zod validation `{ text }` trimmed 1..200 chars (400 with clear message for empty/whitespace/too long), 404 for unknown match.
- Moderation before save/broadcast (`server/src/chat/moderation.ts`):
  - Local word/phrase blocklist runs first (`isLocallyBlocked`), case-insensitive whole-word matching plus abuse phrases, without calling the LLM.
  - Then Groq moderation check with timeout (3 s per model), models read from `GROQ_MODELS`, tries the next model on error/429/unusable reply. If `GROQ_API_KEY` or models are missing, or every model fails/times out, the non-AI fallback allows the message (the blocklist still applies).
  - Blocked messages return 422, are never inserted into `chat_messages` and never broadcast.
- Rate limit (`server/src/chat/rateLimit.ts`): in-memory sliding window per user, 5 messages per 10 s, 6th returns 429 with `Retry-After: 10` and message "Too many messages. You can send 5 messages every 10 seconds." Checked before moderation so spam cannot burn LLM quota, so every request that passes validation/match/rate-limit counts, including a later 422. Chosen simple single-process option (enough for one Render instance).
- Accepted messages are stored in `chat_messages` first, then broadcast (`server/src/chat/events.ts` + `server/src/ws/hub.ts`) as `{ "type": "chat", "message": { id, matchId, userId, name, text, createdAt } }` on the existing match WebSocket group. Ball and leaderboard messages/replay are unchanged.
- `GET /api/matches/:id/chat` (public) returns `{ messages: [...] }` with the latest 50 messages in ascending order (fixed limit chosen for simplicity), 404 for unknown match.
- Schema: added `chat_messages_match_id_idx` on `(match_id, id)`; existing `chat_messages` table already fits.
- Client: `ChatPanel` (mobile-first, Tailwind) added to `HomePage`; `useLiveMatch` now loads recent chat, listens for `type: "chat"` WS messages (deduped by id, max 100), and exposes loading/ready/error chat state.
  - Logged-in fans see a 200-char input with counter; logged-out users see a login hint and read-only chat.
  - Loading skeleton, empty state, load error with retry, network/send errors, and clear 400/401/422/429 messages.
  - Messages render as React text children (plain text, escaped, no HTML injection); shows sender name, local time, wrapped text.
- Tests: `server/test/chat.test.ts` (auth, validation, 404, moderation 422 with no store/broadcast, accepted store-then-broadcast order, admin allowed, 429 after 5 messages, per-user limit, public recent chat order, rate-limit window unit), `server/test/moderation.test.ts` (local blocklist, LLM BLOCK/ALLOW, model retry on 429, timeout fallback, no-key/no-model no-fetch), `server/test/ws.test.ts` (chat broadcast without changing ball messages). Total: 65 tests in 9 files.

### Pending
- Owner deploys Phase 5 to Render and checks on the live link: login hint without token, sending as a fan, 422 for blocked abuse, 429 after 5 quick messages, recent messages loading on refresh, real-time delivery in two browser tabs. Tick README boxes only after live verification.
- Optional owner check on live: Groq moderation model names in `GROQ_MODELS`/`GROQ_API_KEY` (if unset the local blocklist still works).

### How to test locally
```bash
npm install --include=dev
npm run build
npm test
npm run dev
# open http://localhost:5173
# logged out: chat shows recent messages + "Log in or sign up above to join the fan chat."
# log in, send a message, open a second tab/browser: message appears in realtime
# send an abusive message (e.g. "you are an idiot"): 422 message, nothing added to chat list
# send 5 messages quickly, 6th: 429 "Too many messages. You can send 5 messages every 10 seconds."
```
API check: `POST /api/matches/demo/chat` with `Authorization: Bearer <fan token>` and `{ "text": "Hello" }`; `GET /api/matches/demo/chat` is public and returns recent messages.

### Verified locally
- `npm run build` passed (client `tsc -b && vite build`, server `tsc -p tsconfig.json`).
- `npm test` passed: 65 tests in 9 files.
- No server was started for this phase, so no processes left running. Live-link and README checkbox verification remain with the owner.
