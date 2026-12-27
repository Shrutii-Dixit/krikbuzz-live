# AGENTS.md: Krikbuzz Live

Read this fully before doing anything.

## What we are building
A real-time, mobile-first cricket match centre with AI, for a solo competition with a 6-hour budget, due 27 December 2026, 11:59 PM IST. It has a live scoreboard, ball-by-ball feed, over predictions, leaderboard, fan chat and "Ask the match". A simulator drives a demo match that never stops.

Marking: the live link is tested by automated tests, then there is a 20-minute walkthrough of the code. Mandatory features count only if they work on the live link.

| Area | Points |
|---|---|
| Auth and roles | 10 |
| Live feed and data model (sequenced balls, replay, correct scorecard) | 12 |
| Realtime (50 clients, every ball within 1 s, reconnect replay) | 20 |
| Predictions and leaderboard (locking, scoring, no doubles) | 15 |
| Chat (realtime, rate limit, AI moderation) | 10 |
| AI features (grounded commentary and answers, guardrails) | 18 |
| Engineering (contract and unit tests, docs, commits, UX) | 15 |
| Bonus (working live) | +30 |

## Stack (do not change)
- One npm project with workspaces: `/server` (Node 22, Express, ws, TypeScript, pg, zod, jsonwebtoken, bcryptjs) and `/client` (React, Vite, TypeScript, Tailwind).
- Postgres on Neon through `DATABASE_URL`. Plain SQL in `server/src/db/schema.sql`, applied on startup. No ORM.
- Groq for LLM features.
- In production Express serves the built client: one URL for UI, API and WebSocket.
- Tests with Vitest and supertest.
- Deploy on Render (free web service).

## Contract (automated tests use it, follow exactly)
- `GET /api/health` -> `{"status":"ok"}`
- `POST /api/auth/signup {email,password,name}` and `POST /api/auth/login {email,password}` -> `{token,user}`. Bearer token auth.
- `GET /api/matches`
- `GET /api/matches/:id/balls?since=<seq>` -> `{"balls":[...]}`, every ball after seq, ascending.
- WebSocket `/ws?matchId=<id>&since=<seq>`; every ball is JSON with `"type":"ball"` and an increasing integer `seq`.
- `POST /api/matches/:id/predictions {innings,over,bucket}`, bucket `"0-5"`, `"6-10"` or `"11+"`.
- `GET /api/matches/:id/leaderboard`
- `POST /api/matches/:id/chat {text}`
- `POST /api/matches/:id/ask {question}` -> `{answer}`
- `POST /api/matches/:id/simulate`, admin only, bowls one ball.
- The demo match id is `demo`. A new ball at least every 3 seconds, looping forever.

## Rules
- Roles `fan` and `admin`, enforced by server middleware. Signup always creates a fan and ignores any role field. Admin is seeded from env.
- GET routes and the WebSocket are public. POST routes except signup and login need a token. 401 without token, 403 wrong role.
- Validate input with zod. Parameterised SQL only.
- `seq` only increases, across match loops and server restarts.
- One writer stores each ball first, then broadcasts it.
- Overs are 1-based. Wides and no-balls are not legal balls. Run rate = runs * 6 / legal balls.
- Simulator: T20, two innings, one ball every 2.5 s, seeded so every loop is identical. Store a loop number.
- Reconnect: buffer live balls for the new socket, replay from the database after `since`, flush the buffer without duplicates, then go live.
- Predictions: only for the next over, locked when it starts (409), one per user, match, loop, innings and over (409). Score 10 exact, 3 adjacent, scored once.
- Chat: 1 to 200 characters, 5 messages per 10 s per user (429), blocked abuse returns 422 and is never stored or broadcast. Local blocklist first, then LLM check with timeout.
- Commentary: template line at once; AI in the background, one LLM call per over, cached by innings, over and ball. Reject lines with numbers not in the ball data.
- Ask: code and SQL compute every number. The LLM may only choose a question type. Unanswerable questions are refused.
- LLM calls never block the live feed. Each has a timeout and a non-AI fallback. Model names come from `GROQ_MODELS`; on error or 429 try the next. Free quota is small.

## Environment variables
`DATABASE_URL`, `JWT_SECRET`, `GROQ_API_KEY`, `GROQ_MODELS`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `PORT`

Never read, print or commit `.env`. Only maintain `.env.example`.

## Phases
| # | Phase | Done when | Budget |
|---|---|---|---|
| 1 | Skeleton and first deploy | Live `/api/health` returns ok | 30 min |
| 2 | Auth, database, simulator, scorecard | Balls stored, score correct | 45 min |
| 3 | WebSocket, reconnect, load test | 50 clients pass on live link | 45 min |
| 4 | Predictions and leaderboard | Lock and scoring correct | 45 min |
| 5 | Chat, rate limit, moderation | 429 and 422 work | 30 min |
| 6 | Commentary, Ask, innings summary | Answers match data | 50 min |
| 7 | UI states, accessibility, voice, PWA | Good on a phone | 50 min |
| 8 | Final tests, README, walkthrough notes | Submitted | 40 min |

If time runs short, cut in this order: PWA, innings summary, voice, visual polish. Never cut realtime, replay or deployment.

## How to work
- Do only the phase asked for, then stop and wait.
- Keep code small and simple. Comment the reason where it is not obvious. The owner must explain every line in the walkthrough.
- Run build and tests before saying a phase is done. Never claim something works without running it.
- After each phase, update `docs/PROGRESS.md` (done, pending, how to test) and tick README boxes only for features verified on the live link.
- After each phase, report in simple Hinglish: files changed, how they work, how to test, and what the owner must do by hand.
- Do not commit or push; the owner does that.
