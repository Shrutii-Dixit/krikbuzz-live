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
