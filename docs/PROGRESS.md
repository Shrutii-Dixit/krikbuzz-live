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
- WebSocket live broadcast (Phase 3) is not built yet; balls currently persist and are available through the REST API.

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
