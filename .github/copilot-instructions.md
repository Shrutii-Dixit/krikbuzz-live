# Krikbuzz Live project instructions

## STACK
- One npm project with workspaces: `/server` (Node 22, Express, ws, TypeScript, pg, zod, jsonwebtoken, bcryptjs) and `/client` (React, Vite, TypeScript, Tailwind).
- Postgres (Neon) through `DATABASE_URL`. Plain SQL in `/server/src/db/schema.sql`, applied on startup. No ORM.
- In production the Express server serves the built client. One URL for UI, API and WebSocket.
- Tests with Vitest and supertest.

## CONTRACT
- `GET /api/health` -> `{"status":"ok"}`
- `POST /api/auth/signup {email,password,name}` and `POST /api/auth/login {email,password}` -> `{token,user}`. Bearer token auth.
- `GET /api/matches`
- `GET /api/matches/:id/balls?since=<seq>` -> `{"balls":[...]}` with every ball after seq, ascending.
- WebSocket `/ws?matchId=<id>&since=<seq>`. Every ball is JSON with `"type":"ball"` and an increasing integer `"seq"`.
- `POST /api/matches/:id/predictions {innings,over,bucket}`, bucket is `"0-5"`, `"6-10"` or `"11+"`.
- `GET /api/matches/:id/leaderboard`
- `POST /api/matches/:id/chat {text}`
- `POST /api/matches/:id/ask {question}` -> `{answer}`
- `POST /api/matches/:id/simulate`, admin only, bowls one ball.
- The always-live demo match has id `"demo"`.

## RULES
- Roles are fan and admin, enforced by server middleware. Signup always creates a fan and ignores any role field. The admin is seeded from env.
- GET routes and the WebSocket are public. All POST routes except signup and login need a token. 401 without a token, 403 for wrong role.
- Validate all input with zod. Parameterised SQL only.
- `seq` is global per match, only increases, and continues across match loops and server restarts.
- A single writer stores each ball first, then broadcasts it.
- Overs are 1-based. Wides and no-balls are not legal balls. Run rate = runs * 6 / legal balls.
- The simulator bowls every 2.5 seconds: T20, two innings, seeded so every loop is identical, restarting forever. Store a loop number.
- LLM calls never block a request path for the live feed. Every LLM call has a timeout and a non-AI fallback. Model names come from `GROQ_MODELS`; try the next one on error or 429.
- The LLM never calculates or supplies a statistic.

## Working agreement
- Keep the implementation small and straightforward. Explain non-obvious decisions with brief comments.
- Do not add real secrets. Keep environment values in `.env`, which must not be committed.
- Leave a feature unchecked in the README until it works end to end.
