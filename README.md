# 🏏 Krikbuzz Live

A real-time, mobile-first cricket match centre with AI: live scoreboard, ball-by-ball feed, over predictions, leaderboard, fan chat and "Ask the match".

> **Status:** in development. A box in the feature checklist is ticked only when the feature works on the live link.

**Live demo:** _to be added_ · **Demo match id:** `demo`

## Contents
- [Features](#features)
- [Architecture](#architecture)
- [Tech stack](#tech-stack)
- [Getting started](#getting-started)
- [Environment variables](#environment-variables)
- [API reference](#api-reference)
- [WebSocket protocol](#websocket-protocol)
- [Game rules](#game-rules)
- [Design decisions](#design-decisions)
- [Security](#security)
- [Testing](#testing)
- [Deployment](#deployment)
- [Scaling to 100,000 fans](#scaling-to-100000-fans)
- [AI tools used](#ai-tools-used)

## Features

### Mandatory
- [ ] Sign up and log in, with `fan` and `admin` roles enforced on the server
- [ ] Every delivery stored with a sequence number, with a correct scorecard
- [ ] WebSocket fan-out within 1 second, with replay after reconnect
- [ ] Over predictions with locking, scoring and a live leaderboard
- [ ] Realtime chat with rate limit and AI moderation
- [ ] AI commentary for every ball
- [ ] "Ask the match", answered only from stored data
- [ ] Responsive, accessible UI with loading, empty and error states

### Extra
- [ ] AI innings summary with 3 highlights
- [ ] Voice "Ask the match"
- [ ] Offline scorecard (PWA)

## Architecture

```mermaid
flowchart LR
  UI[React web client] -- REST --> API[Express API]
  UI <-- WebSocket --> HUB[WebSocket hub]
  SIM[Ball simulator] --> DB[(Postgres)]
  SIM --> HUB
  API --> DB
  HUB -- replay --> DB
  SIM -. background .-> AI[AI service]
  API --> AI
  AI --> LLM[Groq LLM]
  AI --> DB
```

The API, WebSocket hub, simulator and built frontend run in one Node process, behind one URL.

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | React, Vite, TypeScript, Tailwind CSS |
| Backend | Node.js 22, Express, ws, TypeScript |
| Database | PostgreSQL (Neon), plain parameterised SQL |
| Validation and auth | zod, JWT, bcryptjs |
| AI | Groq API with non-AI fallbacks |
| Tests | Vitest, supertest, custom load test |
| Hosting | Render |

## Getting started

You need Node.js 22 or newer. The current scaffold does not yet use PostgreSQL or Groq; those settings will be needed as the unfinished features are implemented.

```bash
git clone https://github.com/YOUR_USERNAME/krikbuzz-live.git
cd krikbuzz-live
npm install
cp .env.example .env    # then fill in the values
npm run dev
```

| Command | What it does |
|---|---|
| `npm run dev` | Starts server and client for development |
| `npm run build` | Builds for production |
| `npm start` | Runs the production build |
| `npm test` | Runs the tests |

At this stage, the server implements only `GET /api/health` and production static serving for the placeholder UI. Database schema setup and the other API routes are not implemented yet.

## Environment variables

| Name | Purpose |
|---|---|
| `DATABASE_URL` | Postgres connection string |
| `JWT_SECRET` | Long random string used to sign tokens |
| `GROQ_API_KEY` | LLM access |
| `GROQ_MODELS` | Comma-separated model names, tried in order |
| `ADMIN_EMAIL` | Email of the seeded admin |
| `ADMIN_PASSWORD` | Password of the seeded admin |
| `PORT` | Server port |

Never commit `.env`.

## API reference

Protected routes need the header `Authorization: Bearer <token>`.

The routes below describe the intended API contract. Only `GET /api/health` is implemented in the current scaffold.

| Method and path | Access | Body or query | Returns |
|---|---|---|---|
| `GET /api/health` | Public | | `{ "status": "ok" }` |
| `POST /api/auth/signup` | Public | `{ email, password, name }` | `{ token, user }` |
| `POST /api/auth/login` | Public | `{ email, password }` | `{ token, user }` |
| `GET /api/matches` | Public | | Match list |
| `GET /api/matches/:id` | Public | | Score, loop and open over |
| `GET /api/matches/:id/balls` | Public | `?since=<seq>` | `{ balls: [...] }` |
| `POST /api/matches/:id/predictions` | Logged in | `{ innings, over, bucket }` | Saved prediction |
| `GET /api/matches/:id/leaderboard` | Public | | Ranked fans |
| `POST /api/matches/:id/chat` | Logged in | `{ text }` | Saved message |
| `POST /api/matches/:id/ask` | Logged in | `{ question }` | `{ answer }` |
| `POST /api/matches/:id/simulate` | Admin | | Bowls one ball |

| Status | Meaning |
|---|---|
| 400 | Invalid input |
| 401 | Missing or invalid token |
| 403 | Role not allowed |
| 409 | Over already locked, or duplicate prediction |
| 422 | Chat message blocked by moderation |
| 429 | Rate limit exceeded |

## WebSocket protocol

Connect to `/ws?matchId=demo&since=<seq>`.

- Every delivery is a JSON message with `"type": "ball"` and an increasing integer `seq`.
- With `since`, all missed balls arrive in order before live ones.
- Without `since`, only live balls are sent.
- Other message types carry commentary, chat, leaderboard and innings summary updates.

## Game rules

- The demo match is a simulated T20 that loops forever, one ball every 2.5 seconds.
- Overs are numbered from 1. Wides and no-balls are not legal balls.
- Run rate = runs × 6 ÷ legal balls.
- Predict the runs in the next over: `0-5`, `6-10` or `11+`.
- A prediction locks when its over starts. One per fan per over.
- Scoring: 10 points for the right bucket, 3 for an adjacent one.
- Chat allows 5 messages per 10 seconds per user.

## Design decisions

**No missed balls on reconnect.** The server first buffers live balls for the new socket, then replays stored balls after `since`, then flushes the buffer without duplicates. `seq` never resets, even when the match loops or the server restarts.

**Store, then broadcast.** A single simulator writes each ball to the database before sending it, so any ball a fan sees can be replayed.

**No invented numbers.** Code and SQL calculate every statistic. The LLM only identifies the type of question, and answers are built from templates. Questions the data cannot answer are refused. Commentary containing a number that is not in the ball data is rejected. This check cannot catch a wrong name or event.

**AI never blocks the feed.** Each over gets a template line at once. AI commentary is generated in the background only when at least one WebSocket client is watching the match, and at most once every 2 minutes; other overs keep the template. This protects the Groq free quota (about 10 requests/minute and 100 requests/day per model) for judges. A model that returns HTTP 429 is skipped until its `Retry-After` cooldown passes. For `gpt-oss` reasoning models the request sets `reasoning_effort: "low"` and keeps a token cap high enough to avoid empty replies. Still at most one commentary call per over, cached for later loops. Accepted commentary lines are logged with `source=llm` or `source=template`.

**Moderation with a fallback.** A local blocklist runs first, then an LLM check with a timeout. If the LLM is unavailable, the blocklist still applies.

## Security

- Passwords are hashed with bcrypt.
- Signup always creates a `fan`; a `role` sent by the client is ignored.
- Roles are checked by server middleware.
- All input is validated, and all SQL is parameterised.
- Secrets live only in environment variables.

## Testing

```bash
npm test                                        # current health contract test
node scripts/loadtest.mjs https://YOUR-APP-URL  # 50 WebSocket clients
```

The current test checks the health response. Tests for the unfinished features will be added with their implementation. The load test reports delivery delay and missing sequence numbers.

## Deployment

1. Create a Neon Postgres database.
2. On Render, create a web service from this repository.
3. Build command: `npm install --include=dev && npm run build`
4. Start command: `npm start`
5. Add the environment variables.
6. Open `/api/health` to confirm it is running.

A free Render service sleeps after 15 minutes without inbound traffic, so use an uptime monitor to call `/api/health` regularly.

## Scaling to 100,000 fans

The current design is a single process, which is a demo setup and will not hold 100,000 fans.

| What breaks | Fix |
|---|---|
| One server cannot hold all sockets | Several WebSocket servers behind a load balancer |
| Each server only knows its own sockets | Redis pub/sub |
| Simulator would run once per server | One separate simulator service |
| Reconnect storms hit the database | Recent-ball cache and random reconnect delay |
| Chat fan-out grows very fast | Batching, slow mode and sampling |

## AI tools used

- **GitHub Copilot** for writing code
- **Claude** for planning, documentation and debugging
- **Groq** for AI features inside the app
