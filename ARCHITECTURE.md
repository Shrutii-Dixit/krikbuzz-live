# Krikbuzz Live: Architecture

**Live:** https://krikbuzz-live-6g30.onrender.com  
**Demo match id:** `demo`

This document describes how the system is put together, the data model, the main data flows, and the trade-offs and limits of the current single-process demo.

## 1. High-level diagram

```mermaid
flowchart TB
  subgraph Browser["Fan / admin browser (React + Vite + Tailwind + PWA)"]
    UI["Scoreboard, ball feed, commentary, predictions, chat, Ask"]
  end

  subgraph Render["Single Render web service (Express + ws + simulator)"]
    API["Express REST API"]
    IDLE["Idle controller (5 min, in-memory)"]
    HUB["WebSocket hub /ws"]
    SIM["Deterministic T20 simulator"]
    AI["AI helpers: commentary, Ask classification, moderation"]
  end

  subgraph Data["Neon Postgres"]
    DB[("users, matches, balls, predictions,\nchat_messages, commentary_cache, simulator_locks")]
  end

  GROQ["Groq API (optional; GROQ_MODELS tried in order)"]

  UI -- "REST /api/... (except /api/health)" --> API
  UI <-- "WebSocket: ball, chat, commentary, leaderboard" --> HUB
  API --> DB
  HUB -- "replay balls after since" --> DB
  SIM -- "store ball first, then notify" --> DB
  SIM -- "commit then notify" --> HUB
  SIM -. "over-end background work" .-> AI
  API --> AI
  AI --> DB
  AI --> GROQ
  IDLE -- "activity: WS clients + non-health API requests" --- API
  IDLE -- "activity: connected watchers" --- HUB
  IDLE -- "pause timers + release lease; resume on activity" --> SIM
```

Everything except Postgres, Groq and the browser runs in **one Node.js process** on Render:

- **`/client`**: React, Vite, TypeScript, Tailwind, PWA service worker/manifest (`client/vite.config.ts`).
- **`/server`**: Node 22, Express, `ws`, TypeScript, `pg`, `zod`, `jsonwebtoken`, `bcryptjs`.
- Production Express serves the built client from `client/dist`, so UI, API and WebSocket share one URL.
- Postgres is on Neon and uses plain SQL in `server/src/db/schema.sql`, applied idempotently at startup.
- AI is optional. Groq is called only through `server/src/ai/groq.ts`; every AI path has a non-AI fallback.

## 2. Data model

Schema source: `server/src/db/schema.sql`. All queries are parameterised.

### `users`
| Column | Type / rule | Purpose |
|---|---|---|
| `id` | `SERIAL PRIMARY KEY` | User id |
| `email` | `TEXT NOT NULL UNIQUE` | Login email, stored lowercase |
| `password_hash` | `TEXT NOT NULL` | bcrypt hash |
| `name` | `TEXT NOT NULL` | Display name |
| `role` | `TEXT NOT NULL CHECK (role IN ('fan','admin'))` | Server-enforced role |
| `created_at` | `TIMESTAMPTZ DEFAULT NOW()` | Audit time |

### `matches`
| Column | Type / rule | Purpose |
|---|---|---|
| `id` | `TEXT PRIMARY KEY` | `demo` is the seeded match |
| `name` | `TEXT NOT NULL` | Display name |
| `current_loop` | `INTEGER NOT NULL CHECK (>= 1)` | Current deterministic loop number |
| `created_at` | `TIMESTAMPTZ DEFAULT NOW()` | Audit time |

### `balls`
| Column | Type / rule | Purpose |
|---|---|---|
| `seq` | `BIGSERIAL PRIMARY KEY` | Globally increasing delivery id; never resets on loops or restarts |
| `match_id` | FK `matches(id)` | Owning match |
| `loop` | `INTEGER CHECK (>= 1)` | Loop number of this ball |
| `innings` | `INTEGER CHECK (1 or 2)` | Innings |
| `over_number` | `INTEGER CHECK (>= 1)` | 1-based over |
| `ball_number` | `INTEGER CHECK (>= 1)` | Legal-ball number within the over |
| `runs` | `INTEGER CHECK (>= 0)` | Total runs on the delivery, including extras |
| `extra` | `TEXT CHECK (extra IN ('wide','no_ball'))` or NULL | Extras are not legal balls |
| `wicket` | `BOOLEAN DEFAULT FALSE` | Wicket on the delivery |
| `batter`, `bowler` | `TEXT NOT NULL` | Simulated player keys |
| `created_at` | `TIMESTAMPTZ DEFAULT NOW()` | Set from app clock for client delay measurement |

Indexes: `(match_id, seq)` and `(match_id, loop)`.

### `predictions`
- `id BIGSERIAL PRIMARY KEY`
- `user_id` FK `users`, `match_id` FK `matches`
- `loop`, `innings`, `over_number`, `bucket` (`'0-5' | '6-10' | '11+'`)
- `score INTEGER NULL` (NULL until scored once)
- Unique key `(user_id, match_id, loop, innings, over_number)` prevents double predictions.

### `chat_messages`
- `id BIGSERIAL PRIMARY KEY`, `user_id`, `match_id`, `text` (1–200 chars), `created_at`.
- Indexes: `(match_id, created_at)` and `(match_id, id)`.

### `commentary_cache`
- One row per completed over: `(match_id, loop, innings, over_number, ball_number)` unique.
- Stores the template line immediately, then replaces it with a grounded AI line when accepted.
- Startup repairs old bad rows from the pre-fix over-end bug.

### `simulator_locks`
- One row per match: `match_id` PK, `holder`, `expires_at`.
- Acts as a short lease using ordinary SQL so it works over Neon's pooled connections. Only the holder may bowl scheduled balls, which avoids two writers during Render deploy overlaps.

## 3. Main data flows

### 3.1 Server startup
1. `index.ts` checks required env (`DATABASE_URL`, `JWT_SECRET`).
2. `initDatabase()` applies `schema.sql` (idempotent), seeds/upserts the admin from env when both admin vars are present, and inserts the `demo` match if missing.
3. The idle controller, Express app, WebSocket hub and over-end commentary listener are wired.
4. If `SIM_ENABLED=true`, `createSimulator("demo")` acquires the simulator lease and schedules one ball every 2.5 s. `SIM_ENABLED=false` disables only the timer; admin `/simulate` still works.

### 3.2 Ball loop (single writer, store then broadcast)
- The simulator is deterministic: `simulateDelivery(deliveryIndex)` derives the outcome from the loop-local delivery index, so every loop is identical. Early over end is prevented by requiring a legal sixth ball or innings end.
- `bowlBall` serialises writes through an in-process promise chain and locks the match row with `FOR UPDATE`. Each ball and any prediction scoring happen in one transaction.
- Over-end prediction scoring: exact bucket = 10, adjacent = 3, otherwise 0. Only rows with `score IS NULL` are updated, so each prediction scores once. Future unbowled overs score 0 if an innings ends early.
- Only **after COMMIT** does `notifyBall` broadcast via the WebSocket hub. `notifyLeaderboard` and `notifyOverEnd` fire only at over end.
- `seq` is a Postgres `BIGSERIAL`, so it increases across loops and restarts. `latestSeq` lets reconnecting clients resume.

### 3.3 WebSocket connect and reconnect replay
- Client connects to `/ws?matchId=demo&since=<seq>` (public).
- Without `since`: socket goes live and receives only new broadcasts.
- With `since`: socket enters **buffering** mode; live balls that arrive meanwhile are queued. The hub queries stored balls with `seq > since` in ascending order, sends them flagged `replayed: true`, then flushes buffered live balls whose `seq` is newer, clears the buffer and switches to **live**. This avoids gaps and duplicates.
- Message types: `ball`, `chat`, `commentary`, `leaderboard`.
- Heartbeat ping/pong every 30 s drops dead or slow sockets; invalid query parameters close with code 1008.

### 3.4 Live match API and client
- `GET /api/matches/:id` reads match, current-loop balls and recent balls in one `REPEATABLE READ READ ONLY` snapshot so the initial score agrees with `latestSeq`.
- Score maths live in code (`computeScore`, `getMatchProgress`) rather than stored aggregates: runs, wickets, legal balls, overs string and run rate = `runs * 6 / legal balls`; wides/no-balls add runs but not legal balls. Open over is the next over that has not started.
- The React client fetches REST first, subscribes to `/ws`, applies live balls locally, reconnects with backoff and `since`, saves the last scorecard in `localStorage`, and renders loading/empty/error states with accessible tabs and a sticky header.

### 3.5 Auth, roles and security
- Signup validates with zod, hashes with bcrypt and always inserts `role = 'fan'`; any client-supplied role is ignored. Login compares bcrypt hash and returns a 7-day JWT.
- `requireAuth` returns 401 for missing/invalid Bearer tokens; `requireAdmin` returns 403 for a non-admin. POST routes except signup/login are protected; GET routes and `/ws` are public.
- Input is validated with zod; SQL is parameterised; error middleware hides internal errors as 500. Logs never print API keys or prompts.

### 3.6 Predictions and leaderboard
- `POST /api/matches/:id/predictions` locks the match row, computes the next open target from current-loop balls, rejects any other over with 409, and inserts with the unique key (duplicate = 409).
- `GET /api/matches/:id/leaderboard` aggregates `SUM(score)` per user with rank ordering. On over end, the hub fetches and broadcasts the updated leaderboard.

### 3.7 Chat
- `POST /api/matches/:id/chat` requires auth, validates 1–200 chars, checks match existence, then applies the per-user sliding-window rate limit (5 messages / 10 s; 6th = 429 + `Retry-After: 10`).
- Moderation runs the local blocklist first, then a Groq `ALLOW`/`BLOCK` check with a 3 s timeout. Groq failure/timeout falls back to the blocklist result. Blocked messages return 422 and are never stored or broadcast.
- Accepted messages are stored first, then broadcast as `type: "chat"`.

### 3.8 Commentary
- On a real over end, `commentary/service.ts` reads stored balls, computes over stats, builds a template line from those numbers, stores it and broadcasts it immediately.
- In the background it may call Groq only if a WebSocket watcher exists for that match, at most once per 2 minutes, and only once per over (cache + in-flight dedupe). Cache key includes match, loop, innings, over and ball number.
- AI lines shorter than 5 chars, longer than 400, identical to the template, or containing any number not in the over stats are rejected; the template remains. Accepted lines replace the cached/broadcast line and log `source=template` or `source=llm`.
- Commentary is per completed over, not per ball.

### 3.9 Ask the match
- `POST /api/matches/:id/ask` requires auth, validates 1–300 chars, checks match existence and per-user rate limit (5 questions / 10 s; 6th = 429).
- Prompt-injection/secret-extraction patterns are refused locally before any LLM call.
- Code and SQL compute all statistics from stored balls of the current loop. The LLM may only choose one fixed question type (`score`, `summary`, `run_rate`, `innings_scores`, `boundaries`, `extras`, `balls_left`, `last_over`, `target`) or `UNANSWERABLE`; the answer text is generated by templates, never by the LLM. If the LLM fails, local keyword rules choose a type or refuse.
- Answers are cached by match, question and `latestSeq`, so a new ball invalidates the cache. `last_over` means the last completed over (6 legal balls), ignoring an in-progress over.

### 3.10 Groq shared helper and quota guards
- Model names come only from `GROQ_MODELS`; the key from `GROQ_API_KEY`.
- Each attempt has a 3 s AbortController timeout. Errors/timeouts/non-429 failures/empty content try the next model. HTTP 429 parses `Retry-After` seconds or HTTP date, then Groq's `try again in 2m59.952s` wording, then 60 s fallback, and puts that model on an in-memory cooldown shared by commentary, Ask and moderation.
- Default `max_tokens` is 500 (reasoning models spend hidden tokens), and `gpt-oss` models also send `reasoning_effort: "low"` so content is not empty.
- All callers have non-AI fallbacks and never block the ball feed.

### 3.11 Idle pausing for Neon free tier (5 minutes)
Neon's free tier allows **100 CU-hours per month**, and the demo must stay available until 31 January. To avoid paying compute hours for an idle simulator and lease renewals:

- `server/src/runtime/idle.ts` tracks connected WebSocket watchers and in-flight non-health API requests (`/api/health` is excluded and never touches the database).
- After **5 minutes** with no WebSocket client and no API request, it:
  1. pauses the simulator (clears ball/retry timers, waits for any in-flight tick),
  2. stops lease renewal and releases the lease row,
  3. waits for any commentary background task already triggered by the last ball,
  4. closes the Postgres pool.
- No database queries, ball writes or lease updates run while paused.
- The next WebSocket client or non-health API request immediately wakes the runtime: the simulator acquires the lease and restarts from the stored loop state, and the DB pool reconnects lazily. `/api/health` always replies `{"status":"ok"}` without waking the simulator or database.
- Match state is unchanged across pauses: the next ball is derived from stored balls and the loop number, so the match keeps looping identically. All contract endpoints keep the same routes and response shapes.
- Trade-off: the first request after a long quiet period may wait briefly for the simulator lease and a new Neon connection; that is the cost of letting Neon suspend.

## 4. Trade-offs

| Choice | Benefit | Cost |
|---|---|---|
| Single Node process | Simple deploy, one URL, one writer | Cannot hold huge socket counts or share rate limits/caches across instances |
| Postgres table lease (`simulator_locks`) | Works through Neon pooling during deploy overlap | Extra query per ball for renewal; idle pause releases it |
| Store first, then broadcast | Every seen ball is replayable; reconnect is consistent | Ball commit latency is on the live path |
| Buffer + DB replay + dedupe | No lost or duplicate balls on reconnect | Extra DB query and temporary per-socket buffer |
| Deterministic simulator | Every loop is testable and repeatable | Unrealistic cricket (e.g. no strike rotation) |
| AI only classifies / fills commentary | No invented numbers; code computes stats | Limited question set; some valid questions are refused |
| Template first, AI background replace | Feed never waits for LLM | Most overs stay template under tiny free quotas |
| 5-minute idle pause | Long idle periods use zero DB/lease compute; stays in Neon free CU-hours | First request after idle reconnects/renews lease |
| `localStorage` + service worker cache | Last scorecard/feed visible offline | Live updates and POST actions still need network |

## 5. Limits and known gaps

- **Neon free tier:** roughly 100 CU-hours/month; the 5-minute idle pause and `/api/health` not touching DB are what keep the service inside that budget. With real traffic the simulator stays awake while clients/API are active.
- **Groq free tier:** about 10 requests/minute and 100 requests/day per model. Commentary is watcher-gated and capped at one AI attempt per 2 minutes; 429s trigger cooldowns; Ask/moderation fall back to local logic.
- **No strike rotation:** the simulator keeps one batter key until a wicket (`BATTERS[Math.min(wickets, ...)]`); odd runs and over ends do not rotate strike. Batter runs/balls in the UI are simplified from the stored batter key.
- **Commentary is per over:** generated on over end and cached; not a ball-by-ball AI feed. Grounding rejects unknown numbers but cannot detect an invented name/event.
- **Moderation fallback:** if Groq is missing/failing, the local blocklist still blocks obvious abuse, but other messages are allowed.
- **Single-process in-memory state:** chat/Ask rate limits, Ask cache, commentary 2-minute throttle and Groq cooldowns reset on restart and are not shared across multiple instances. The simulator lease only coordinates ball writers.
- **One demo match:** only `demo` is seeded; no admin UI (admin `/simulate` is API only).
- **PWA offline scope:** service worker caches the last GET responses and `localStorage` stores the last scorecard; live WebSocket and writes need a connection.
- **Not built (optional/cut):** AI innings summary with 3 highlights, voice "Ask the match".
- **Render free tier:** sleeps after 15 minutes without inbound traffic; an external uptime check on `/api/health` keeps the web service responsive without waking the simulator or database.
- **Scaling path for 100,000 fans:** multiple WS servers behind a load balancer, Redis pub/sub, a dedicated simulator service, shared rate-limit/cache/cooldown store, and caching recent balls to absorb reconnect storms. The current architecture is intentionally a single-instance demo.
