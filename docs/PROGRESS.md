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

## Phase 6: AI features (commentary and Ask the match)

Status: done locally with mocked LLM; live deploy, real Groq check and live verification pending (owner). AI innings summary was left out because it is optional in the cut order and not part of the contract.

### Done
- Shared Groq helper (`server/src/ai/groq.ts`): reads `GROQ_API_KEY` and model names from `GROQ_MODELS` (comma-separated), tries each model in order, 3 s timeout per model, moves to the next model on error, timeout, non-OK response or 429, returns `null` when all fail so callers use a non-AI fallback. No key or no models means no fetch call.
- Commentary (`server/src/commentary/`):
  - Simulator fires a new `onOverEnd` event after the over-ending ball is stored, broadcast and leaderboard-scored; `server/src/index.ts` listens and starts commentary as fire-and-forget background work so live balls are never delayed.
  - `stats.ts`: pure `computeOverStats` uses stored balls for the match/loop/innings/over to compute over runs, wickets, fours, sixes and score; `buildTemplateCommentary` builds the plain template line; `hasOnlyGroundedNumbers` rejects any AI line containing a number not present in those stats.
  - `service.ts`: cache is checked first by `(match_id, loop, innings, over)`; on miss it loads stored balls, stores and broadcasts the template line at once, then makes one background LLM call for the over. Valid grounded AI text replaces the cached/broadcast line; failures, timeouts or ungrounded lines keep the template. Duplicate in-flight calls for the same over are deduped.
  - Schema: `commentary_cache` now has `loop` and a unique index on `(match_id, loop, innings, over_number, ball_number)`; startup SQL safely adds `loop` and drops the old unique constraint on existing databases. This reconciles the earlier innings/over/ball wording with the match/loop/innings/over cache key.
  - WebSocket hub broadcasts `{ "type": "commentary", "matchId", "commentary": { id, matchId, loop, innings, over, ball, text, createdAt } }` after storage, without changing ball replay/dedupe or other message types.
  - `GET /api/matches/:id/commentary` (public) returns the latest 20 entries in ascending order for initial UI load; 404 for unknown match.
- Ask the match (`server/src/ask/`):
  - `POST /api/matches/:id/ask { question }` requires Bearer auth (401), zod validates trimmed question length 1..300 (400), 404 for unknown match, in-memory rate limit 5 questions per 10 s per user (6th returns 429 with `Retry-After: 10`).
  - `classifier.ts`: the LLM may only reply with one fixed label (`score`, `summary`, `run_rate`, `innings_scores`, `boundaries`, `extras`, `balls_left`, `last_over`, `target`, or `UNANSWERABLE`). Prompt-injection/secret-extraction attempts are refused locally before any LLM call; questions are passed to the LLM as untrusted data and no secrets are included. If the LLM is unavailable or returns an unusable reply, local keyword rules pick a label or refuse.
  - `stats.ts`: every number in an answer is computed in code from stored balls for the match/current loop; the LLM never writes the answer text. Unanswerable/off-topic questions return a plain refusal answer.
  - `cache.ts`: normalized repeated questions are cached per match, user question and latest ball `seq`, so a new ball naturally invalidates old answers.
- Client (mobile-first, Tailwind):
  - `useLiveMatch` loads recent commentary (`GET /api/matches/:id/commentary`), listens for `type: "commentary"` WS messages, updates the entry for the same match/loop/innings/over in place (template replaced by AI line) and exposes loading/ready/error state.
  - `CommentaryFeed` renders plain-text over summaries newest-first with loading, empty, error+retry states.
  - `AskPanel` has suggested questions, a 300-char input for logged-in users, login hint when logged out, loading/empty/error states with retry, 401/429/400 messages, and plain-text answers.
  - Added both panels to `HomePage`.
- Tests: `server/test/groq.test.ts` (missing key/models, model retry on 429/error, all fail, timeout), `server/test/commentary.test.ts` (stats/template, template then grounded AI, cache hit and one LLM call per over, loop-keyed cache, LLM failure fallback, ungrounded number rejection, empty-over guard, public recent commentary route), `server/test/ask.test.ts` (401/400/404, LLM label-only flow and code-computed stats, supported question types, refusals, injection block without LLM, cache invalidation on new ball, local fallback, rate limit 429 and per-user), `server/test/ws.test.ts` (commentary broadcast without changing ball messages). Total: 90 tests in 12 files.

### Pending
- Owner deploys Phase 6 to Render and verifies on the live link: commentary appears after each over and updates when AI text arrives, `GET /api/matches/demo/commentary` works, Ask requires login, answers match the scoreboard, off-topic/secret questions are refused, 6th Ask in 10 s returns 429. Tick README boxes only after live verification.
- Owner checks `GROQ_API_KEY` and `GROQ_MODELS` are set on Render; without them templates and local Ask fallback still work.

### How to test locally
```bash
npm install --include=dev
npm run build
npm test
npm run dev
# open http://localhost:5173
# wait for an over to end (or use admin simulate): commentary card shows the template first, then a grounded AI line if Groq is configured
# log in, try suggested Ask buttons or type "What is the score?"; answer should match scoreboard
# ask "Who will win the World Cup?" -> refusal; ask 6 questions quickly -> 429
```
API checks: `GET /api/matches/demo/commentary` public; `POST /api/matches/demo/ask` with `Authorization: Bearer <fan token>` and `{ "question": "What is the run rate?" }` returns `{ "answer": "..." }`. With no `GROQ_API_KEY`, templates and local keyword matching answer supported question types.

### Verified locally
- `npm run build` passed (client `tsc -b && vite build`, server `tsc -p tsconfig.json`).
- `npm test` passed: 90 tests in 12 files.
- Groq calls were mocked in tests; no real LLM call or server process was used, so no processes left running. Live-link, real Groq behavior and README checkbox verification remain with the owner.

## Phase 7: UI states, accessibility, voice, PWA

Status: done locally; live verification pending (owner). Voice was cut in the allowed cut order (PWA and visual polish were completed instead).

### Done
- Dark stadium theme with one bright accent (`volt` #d9ff4a) in `client/tailwind.config.js` and `client/src/style.css`; mobile-first layout (`max-w-md`, designed for 360px screens) with a sticky top header. No real logos, photos or real cricketers: abstract stumps-and-ball icons in `client/public/` and fictional teams `Malabar Monsoon` vs `Nilgiri Nomads` with fictional full player names in `client/src/lib/presentation.ts`.
- Sticky large-score header (`Scoreboard.tsx`): score, overs, CRR, current batter runs/balls, open-target pill. Shows `Open: Next loop Over 1` at loop end. Both the header and `PredictionsPanel` use the shared `describeOpenTarget`/`targetKey` helpers so they agree, and being logged out no longer shows a misleading "Locked" label.
- Tabs `Live / Predict / Chat / Ask / Leaderboard` (`HomePage.tsx`) with proper `tablist`/`tab`/`tabpanel` ARIA, roving `tabIndex`, ArrowLeft/ArrowRight/Home/End keyboard navigation, and a visible `:focus-visible` volt outline. All panels have loading/empty/error states (feed errors also have retry).
- `This over` chip strip (`ThisOver.tsx` + `ballChip` in `matchStats.ts`) with distinct labels/colours: `4` volt, `6` violet, `W` red, `WD` amber, `NB` orange, dot/runs neutral. Shown for the latest over of the current loop and innings, rebuilt from stored balls so it survives refresh.
- Batter runs and milestone detection are computed from stored balls of the current loop and innings only (`client/src/lib/matchStats.ts`); wides give 0 batter runs and no ball faced, no-balls subtract the 1-run penalty and count as a ball faced. Server `GET /api/matches/:id` now includes `loopBalls` (all stored balls of the current loop) so this works after refresh; `applyBallToMatch` keeps them in sync live and resets them on a new loop.
- Celebrations (`useMatchEffects.ts`, `EffectsOverlay.tsx`):
  - 4: scorecard flash + `FOUR!` banner.
  - 6: `canvas-confetti` burst + large `SIX!`.
  - Batter 50: fireworks bursts + player card (`FIFTY!`); 100: bigger/longer fireworks + `CENTURY!` card.
  - Wicket: red `OUT!` banner, no fireworks (wicket takes priority over any boundary/milestone).
  - Each effect lasts under 2 s, replaces any running effect (never stacked), cleans up timers/confetti, is `pointer-events-none`, and sits below the sticky score header so taps and the score are never blocked/hidden. `prefers-reduced-motion` skips confetti and CSS animations.
  - Only new live balls celebrate: initial load sets no live event, and server WebSocket replay balls are flagged `replayed: true` (`server/src/ws/hub.ts`) so the client updates the score without celebrating old deliveries. Buffered balls that arrive live during replay still update normally.
- Accessibility: dedicated `role="status" aria-live="polite"` region announces each new live ball (`describeBallAnnouncement`), score is an `aria-live` region, tabs/panels labelled, decorative overlay `aria-hidden`, form inputs labelled (base 16px text to avoid mobile zoom).
- PWA (`client/vite.config.ts` + `client/index.html`): `vite-plugin-pwa` with manifest (name, standalone, theme/background `#04080a`, 192/512 PNG + SVG icons), Workbox precache, `navigateFallback`, and `NetworkFirst` runtime caching for the match scorecard and leaderboard/chat/commentary endpoints. Client also saves the last match scorecard in `localStorage`; if the match fetch fails offline, `useLiveMatch` shows the cached scorecard, keeps retrying the WebSocket, and `HomePage` shows an offline banner. Service worker is generated in production builds only (`npm run build` emits `dist/manifest.webmanifest`, `dist/sw.js`, `dist/registerSW.js`).
- Dependencies added to `client`: `canvas-confetti`; dev: `@types/canvas-confetti`, `vite-plugin-pwa`.
- Tests added: `client/src/lib/matchStats.test.ts` (batter runs/extras, loop/innings filtering, current batter, latest over, chip tones/labels, four/six/wide/no-ball-four/wicket priority/fifty once/hundred priority, announcements), `client/src/lib/presentation.test.ts` (fictional teams/players, loop-end target wording shared with header, target keys), extended `client/src/lib/liveScore.test.ts` (loopBalls kept, deduped, reset on new loop). Server tests extended: `server/test/ws.test.ts` asserts replayed flags, `server/test/predictions.test.ts` asserts `loopBalls` in `GET /api/matches/:id`. Total: 109 tests in 14 files.

### Pending
- Owner deploys Phase 7 to Render and verifies on the live link: 360px phone layout, sticky score header, tabs and keyboard navigation, this-over chips, 4/6/wicket/50/100 celebrations (only on new live balls, not refresh/replay), reduced motion, loop-end header/prediction agreement, and PWA install/offline scorecard. Tick README boxes only after live verification.
- Owner may optionally add voice input (cut first in the allowed cut order).

### How to test locally
```bash
npm install --include=dev
npm run build
npm test
# production build (needed for PWA service worker):
npm start
# open http://localhost:3000 in a mobile viewport (360px wide)
# tabs: click or focus tablist and use Left/Right/Home/End
# live tab: watch This over chips and scorecard flash/confetti on boundaries/wickets/milestones
# predict tab: at loop end header shows "Open: Next loop Over 1" and prediction panel shows the same
# PWA: DevTools > Application > Manifest/Service Workers; reload once online, then go offline and reload to see the last scorecard
```
Note: service worker/PWA install checks need the production server (`npm start`) and `http://localhost` or HTTPS; `npm run dev` does not register the service worker.

### Verified locally
- `npm run build` passed (client `tsc -b && vite build`, server `tsc -p tsconfig.json`); build emitted `dist/manifest.webmanifest`, `dist/sw.js` (precache 8 entries) and PWA icons.
- `npm test` passed: 109 tests in 14 files (fireworks/confetti are visual and were not run in a browser; logic is unit tested).
- `npm audit --omit=dev`: 0 vulnerabilities. Full `npm audit` reports 4 moderate issues in dev build tooling only (`glob`/`minimatch` via `workbox-build`/`vite-plugin-pwa`); no production dependency vulnerabilities.
- No server was started for this phase, so no processes left running. Live-link, visual and PWA offline behavior verification remain with the owner.

## Live bug fixes before Phase 7 deploy

Status: fixed locally; owner needs to deploy and verify on the live link.

### Fixed
- Premature over end in `server/src/matches/simulator.ts`: a wide/no-ball as the first delivery of a new over left the legal-ball count on a multiple of 6, so the old condition ended the new over immediately. Over end now requires a legal sixth ball (`outcome.extra === null && settledLegal % 6 === 0`) or the innings ending. Prediction scoring and `notifyOverEnd` (commentary) now fire only at the real over end.
- Existing bad database rows repaired idempotently on startup in `server/src/db/schema.sql`:
  - Prediction scores are recomputed from stored balls: completed overs and ended innings get correct scores, unfinished overs go back to `NULL` so the fixed simulator scores them when the over really ends.
  - `commentary_cache` rows for fake over ends (for example `ball_number = 1` from a wide/no-ball) are deleted; real over-end rows are kept.
  - Old `sixs` typos already stored in `commentary_cache` text are replaced with `sixes`.
- Spelling/grammar: shared `server/src/lib/plural.ts` handles `six -> sixes` and singular/plural counts. Commentary templates now say `1 four`, `2 sixes`, `0 sixes`, `1 run`, `1 wicket`; Ask answers use the shared helper too (for example `1 wide` vs `2 wides`, `1 legal ball` vs `2 legal balls`, `1 run` vs `2 runs`).
- Why AI commentary stayed template-only: the configured Groq models are reasoning models (`openai/gpt-oss-*`), and the old `max_tokens: 100` was fully used by hidden reasoning tokens (`finish_reason=length`, `completion_tokens_details.reasoning_tokens=98`), so `choices[0].message.content` was empty for every configured model and `callGroq` silently returned `null`. A direct probe with `max_tokens: 500` returned non-empty content from both models.
  - `server/src/ai/groq.ts` now defaults to 500 tokens, logs safe failure details (model name, HTTP status/error code, timeout/network error, empty content with `finish_reason` and reasoning token count; never the API key or prompt) and tries the next model.
  - Commentary uses 500 tokens, Ask classifier 500, chat moderation 300. `server/src/commentary/service.ts` now logs why an AI reply was kept as template: LLM failure, unavailable, too short, too long, same as template, or numbers not in the ball data (with the offending numbers; prompt tightened to use only numbers verbatim in stats). Accepted AI lines log `Commentary AI accepted`.
- Regression tests added: simulator no-ball at start of over 16 does not end the over or score predictions until the sixth legal ball; template singular/plural including `sixes`; commentary rejection/LLM-error safe logs; Groq empty-content log and reasoning-friendly token cap. Total: 113 tests in 14 files.

### How to test locally
```bash
npm run build
npm test
npm start
# watch server logs after an over ends:
# "Commentary AI accepted for demo:loop...:innings...:over..." means the AI line replaced the template
# "Commentary AI rejected ... numbers not in ball data (...)" shows the exact reason if a line is rejected
# GET /api/matches/demo/commentary should show "sixes" (not "sixs") and AI lines after over ends
```

### Verified locally
- `npm run build` passed.
- `npm test` passed: 113 tests in 14 files.
- Direct Groq API probe with the configured models (no secrets printed) returned non-empty content with the new token limit.
- No server was left running; live-link verification and README ticks remain with the owner after deploy.

## Live quota, last-over Ask and player-card fixes

Status: fixed locally; owner needs to deploy and verify on the live link.

### Fixed
- Groq quota protection for commentary (`server/src/commentary/service.ts`, `server/src/index.ts`, `server/src/ws/hub.ts`):
  - `WsHub.watcherCount(matchId)` reports connected WebSocket clients; `index.ts` passes `hasWatchers: () => hub.watcherCount(matchId) > 0` to commentary.
  - No watcher: commentary stays template only and logs `Commentary LLM skipped ... no WebSocket watcher`.
  - At most one commentary LLM call every 2 minutes (`COMMENTARY_LLM_MIN_INTERVAL_MS = 120000`); overs inside that window keep the template and log `2-minute limit`. Still only one call per over via cache + in-flight dedupe.
  - Every accepted line is logged with its source: `Commentary accepted for ...: source=template` or `source=llm`.
- Groq 429 cooldown and reasoning settings (`server/src/ai/groq.ts`, `server/src/chat/moderation.ts`):
  - After HTTP 429, that model is skipped until its retry-after passes. Parses the `Retry-After` header (seconds or HTTP date), falls back to Groq error wording like `try again in 2m59.952s`, then 60s. Cooldown map is shared by commentary, Ask and moderation.
  - `gpt-oss` models now send `reasoning_effort: "low"`; max tokens kept at 500 (commentary, Ask, moderation) so content is not empty.
  - Ask classification and chat moderation keep their existing non-AI fallbacks when models are cooling down or fail.
- Ask last over (`server/src/ask/stats.ts`): `What happened in the last over?` now uses the last completed over (6 legal balls), ignoring an in-progress current over; answer includes innings, over number, runs and wickets. If no over is complete yet: `No completed over has been bowled in this match yet.`
- Player card visibility (`client/src/pages/HomePage.tsx`, `client/src/components/EffectsOverlay.tsx`, `client/src/lib/effectsLayout.ts`): header height is measured with `ResizeObserver`; celebration overlays (including 50/100 player card) start below the sticky header instead of at `top-[30%]`, so the card is fully visible and the score is never hidden.
- README design decisions document the 2-minute/watcher quota limit, 429 cooldown, `reasoning_effort`, source logs and fallbacks.
- Tests added: Groq 429 cooldown/retry-after parsing, gpt-oss `reasoning_effort` + max_tokens, moderation cooldown/reasoning_effort, commentary no-watcher skip, 2-minute throttle, source logs, WS watcher count, Ask last-completed-over and no-completed-over cases, overlay layout offset. Total: 123 tests in 15 files.

### Verified locally
- `npm run build` passed (client `tsc -b && vite build`, server `tsc -p tsconfig.json`).
- `npm test` passed: 123 tests in 15 files.
- No server was left running; live-link verification (including Render logs and 360px player-card check) remains with the owner after deploy.

## Phase 8: Final check, docs and walkthrough

Status: done locally; commit/push left to the owner.

### Final check against AGENTS.md
- Contract checked in code and on the live link (`https://krikbuzz-live-6g30.onrender.com`): `/api/health`, matches, balls, leaderboard, chat, commentary, PWA manifest/service worker and WebSocket replay with `since` all responded correctly.
- Live checks: missing-token POSTs (predictions, chat, ask, simulate) returned 401; fresh fan signup ignored `role: "admin"` and returned a `fan`; fan simulate returned 403; wrong-over prediction returned 409; blocked chat returned 422; Ask answered `What happened in the last over?` with the last completed over and refused an off-topic question.
- No mandatory contract or feature gap found in code. Extra features `AI innings summary with 3 highlights` and voice `Ask the match` are intentionally not built (cut in the allowed cut order) and remain unticked in README.
- Docs were stale: README still described the Phase 1 scaffold and had no limitations. Fixed in README (`README.md`): live URL, setup, architecture, API/WS contract, AI usage, limitations (Groq free limits, no strike rotation, single-process state, PWA offline scope, unbuilt extras), testing/load-test results, deployment and ticked working feature boxes.
- Created `docs/Krikbuzz_Walkthrough.docx`: 5 pages in simple Hinglish with only code/git-history facts, the three real fixed problems (wide/no-ball early over end, empty AI replies from low `max_tokens`, Groq 429 quota), the live load test (50 clients, max 628 ms, 0 missing, 0 duplicates; earlier failed run max 1576 ms with cause unconfirmed) and 15 likely interview questions.
- No code changes were needed in Phase 8; no secrets were read or written.

### Verified locally
- `npm run build` passed (client `tsc -b && vite build` with PWA assets, server `tsc -p tsconfig.json`).
- `npm test` passed: 123 tests in 15 files.
- No server was left running.

## Submission fixes: Neon idle pause and docs

Status: done locally; commit/push and deploy left to the owner.

### Done
- Added `server/src/runtime/idle.ts` (5-minute idle controller):
  - Tracks connected WebSocket watchers and in-flight non-health API requests (`/api/health` excluded).
  - After 5 minutes with none, pauses the simulator, releases the lease, waits for commentary background work from the last ball, and closes the Postgres pool. No timers, lease updates or DB queries run while paused.
  - Wakes immediately on the next WebSocket client or API request.
- Refactored `server/src/matches/simulator.ts` to expose `createSimulator()` with `pause()`, `resume()`, `stop()`, `isPaused()` and `isRunning()` (while keeping `startSimulator()` compatible). Pause clears timers, waits for in-flight lease/ball queries, and releases the lease; resume reacquires the lease immediately (including the same holder's own reacquire). The simulator still loops from stored state with no contract changes.
- Wired idle control in `server/src/index.ts` and `server/src/app.ts` (app factory `createApp(idle)`; default `app` unchanged for tests). `/api/health` stays before the activity middleware and never touches DB or wakes the simulator.
- `server/src/ws/hub.ts` notifies the idle controller when a valid WebSocket client joins or leaves.
- Added `ARCHITECTURE.md` at repo root: diagram, data model, all data flows, AI/idle designs, trade-offs and limits.
- Updated `README.md`: feature status, live architecture/idle pause, Windows/PowerShell setup, `.env.example` reference, test logins (`demo-fan@krikbuzz.test`, `demo-admin@krikbuzz.test`, password placeholders), idle-pause trade-off, updated test count, and an honest AI usage log (OpenCode with DeepSeek wrote code; Claude helped plan and debug).
- Added tests in `server/test/idle.test.ts` and `server/test/ws.test.ts`: exact 5-minute pause, request and WebSocket wake behavior, in-flight request hold, health not calling idle/DB or waking a paused runtime, match API resume, simulator pause/resume/stop with no lease renewal or queries while paused, WS watcher join/leave notifications, and no leaderboard DB query when nobody is watching.
- No `.env` file was read. No commit/push was done.

### Verified locally
- `npm run build` passed (client with PWA assets + server).
- `npm test` passed: 132 tests in 16 files.
- No server was left running.
