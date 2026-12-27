import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { getPool, query } from "../db/pool";
import { requireAdmin, requireAuth } from "../auth/middleware";
import { BALL_COLUMNS, toBall, type BallRow } from "./ball";
import { getLeaderboard, toPrediction, type PredictionRow } from "./predictions";
import { getMatchProgress } from "./score";
import { bowlBall } from "./simulator";

export const matchesRouter = Router();

interface MatchRow {
  id: string;
  name: string;
  current_loop: number;
}

function handle(fn: (request: Request, response: Response) => Promise<void>) {
  return (request: Request, response: Response, next: NextFunction): void => {
    fn(request, response).catch(next);
  };
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "23505";
}

const predictionSchema = z.object({
  innings: z.number().int().min(1).max(2),
  over: z.number().int().min(1).max(20),
  bucket: z.enum(["0-5", "6-10", "11+"])
});

matchesRouter.get(
  "/",
  handle(async (_request, response) => {
    const result = await query<MatchRow>("SELECT id, name, current_loop FROM matches ORDER BY id");
    response.json(
      result.rows.map((row) => ({
        id: row.id,
        name: row.name,
        loop: Number(row.current_loop)
      }))
    );
  })
);

matchesRouter.get(
  "/:id/balls",
  handle(async (request, response) => {
    const sinceSchema = z.object({ since: z.string().regex(/^\d*$/).optional() });
    const parsed = sinceSchema.safeParse(request.query);
    if (!parsed.success) {
      response.status(400).json({ error: "Invalid since parameter" });
      return;
    }
    const since = parsed.data.since ? Number(parsed.data.since) : 0;
    if (!Number.isSafeInteger(since)) {
      response.status(400).json({ error: "Invalid since parameter" });
      return;
    }

    const matchResult = await query<MatchRow>(
      "SELECT id, name, current_loop FROM matches WHERE id = $1",
      [request.params.id]
    );
    if (matchResult.rowCount === 0) {
      response.status(404).json({ error: "Match not found" });
      return;
    }

    const ballsResult = await query<BallRow>(
      `SELECT ${BALL_COLUMNS}
       FROM balls
       WHERE match_id = $1 AND seq > $2
       ORDER BY seq ASC`,
      [request.params.id, since]
    );
    response.json({ balls: ballsResult.rows.map(toBall) });
  })
);

matchesRouter.get(
  "/:id",
  handle(async (request, response) => {
    // Read score, recent balls and latestSeq from one snapshot so a new ball cannot
    // land between queries and make the initial score disagree with the WS cursor.
    const snapshot = await (async () => {
      const client = await getPool().connect();
      try {
        await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
        const matchResult = await client.query<MatchRow>(
          "SELECT id, name, current_loop FROM matches WHERE id = $1",
          [request.params.id]
        );
        const match = matchResult.rows[0];
        if (!match) {
          await client.query("ROLLBACK");
          return null;
        }

        const ballsResult = await client.query<BallRow>(
          `SELECT ${BALL_COLUMNS}
           FROM balls
           WHERE match_id = $1 AND loop = $2
           ORDER BY seq ASC`,
          [match.id, match.current_loop]
        );

        const recentResult = await client.query<BallRow>(
          `SELECT ${BALL_COLUMNS}
           FROM balls
           WHERE match_id = $1
           ORDER BY seq DESC
           LIMIT 20`,
          [match.id]
        );

        await client.query("COMMIT");
        return {
          match,
          balls: ballsResult.rows.map(toBall),
          recentBalls: recentResult.rows.map(toBall).reverse()
        };
      } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    })();

    if (!snapshot) {
      response.status(404).json({ error: "Match not found" });
      return;
    }

    const { match, balls, recentBalls } = snapshot;
    const latestSeq = recentBalls.length > 0 ? recentBalls[recentBalls.length - 1].seq : 0;
    const progress = getMatchProgress(Number(match.current_loop), balls);
    const activeScore = progress.activeScore;
    const target = progress.target;

    response.json({
      id: match.id,
      name: match.name,
      loop: Number(match.current_loop),
      innings: progress.activeInnings,
      openInnings: target.innings,
      openOver: target.over,
      nextOver: target,
      score: {
        runs: activeScore.runs,
        wickets: activeScore.wickets,
        legalBalls: activeScore.legalBalls,
        overs: activeScore.overs,
        runRate: activeScore.runRate,
        openOver: target.over
      },
      inningsScores: [
        { innings: 1, ...progress.firstScore },
        { innings: 2, ...progress.secondScore }
      ],
      // All stored balls of the current loop let the UI compute batter runs after refresh.
      loopBalls: balls,
      recentBalls,
      latestSeq
    });
  })
);

matchesRouter.get(
  "/:id/leaderboard",
  handle(async (request, response) => {
    const matchId = String(request.params.id);
    const matchResult = await query<{ id: string }>(
      "SELECT id FROM matches WHERE id = $1",
      [matchId]
    );
    if (matchResult.rowCount === 0) {
      response.status(404).json({ error: "Match not found" });
      return;
    }

    const leaderboard = await getLeaderboard(matchId);
    response.json(leaderboard);
  })
);

matchesRouter.post(
  "/:id/predictions",
  requireAuth,
  handle(async (request, response) => {
    const parsed = predictionSchema.safeParse(request.body);
    if (!parsed.success) {
      response.status(400).json({ error: "Invalid input" });
      return;
    }

    const matchId = String(request.params.id);
    const user = request.user;
    if (!user) {
      response.status(401).json({ error: "Unauthorized" });
      return;
    }

    const client = await getPool().connect();
    let prediction: PredictionRow | null = null;
    try {
      await client.query("BEGIN");
      // Lock the match row so a ball cannot start the over while we validate/insert.
      const matchResult = await client.query<MatchRow>(
        "SELECT id, name, current_loop FROM matches WHERE id = $1 FOR UPDATE",
        [matchId]
      );
      const match = matchResult.rows[0];
      if (!match) {
        await client.query("ROLLBACK");
        response.status(404).json({ error: "Match not found" });
        return;
      }

      const ballsResult = await client.query<BallRow>(
        `SELECT ${BALL_COLUMNS}
         FROM balls
         WHERE match_id = $1 AND loop = $2
         ORDER BY seq ASC`,
        [match.id, match.current_loop]
      );
      const target = getMatchProgress(
        Number(match.current_loop),
        ballsResult.rows.map(toBall)
      ).target;

      if (parsed.data.innings !== target.innings || parsed.data.over !== target.over) {
        await client.query("ROLLBACK");
        response.status(409).json({ error: "Only the next over is open for predictions" });
        return;
      }

      try {
        const inserted = await client.query<PredictionRow>(
          `INSERT INTO predictions (user_id, match_id, loop, innings, over_number, bucket)
           VALUES ($1, $2, $3, $4, $5, $6)
           RETURNING id, user_id, match_id, loop, innings, over_number, bucket, score, created_at`,
          [
            user.id,
            match.id,
            target.loop,
            target.innings,
            target.over,
            parsed.data.bucket
          ]
        );
        prediction = inserted.rows[0];
      } catch (error) {
        if (isUniqueViolation(error)) {
          await client.query("ROLLBACK");
          response.status(409).json({ error: "You already predicted this over" });
          return;
        }
        throw error;
      }

      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }

    response.json({ prediction: toPrediction(prediction!) });
  })
);

matchesRouter.post(
  "/:id/simulate",
  requireAuth,
  requireAdmin,
  handle(async (request, response) => {
    const ball = await bowlBall(String(request.params.id));
    if (!ball) {
      response.status(404).json({ error: "Match not found" });
      return;
    }
    response.json({ ball });
  })
);
