import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { getPool, query } from "../db/pool";
import { requireAdmin, requireAuth } from "../auth/middleware";
import { BALL_COLUMNS, toBall, type Ball, type BallRow } from "./ball";
import { computeScore, type Score } from "./score";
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

function inningsComplete(score: Score): boolean {
  return score.legalBalls >= 120 || score.wickets >= 10;
}

function scoreInnings(balls: Ball[], innings: number): Score {
  return computeScore(balls.filter((ball) => ball.innings === innings));
}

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

    const firstScore = scoreInnings(balls, 1);
    const secondScore = scoreInnings(balls, 2);

    let activeInnings = balls.length > 0 ? balls[balls.length - 1].innings : 1;
    if (activeInnings === 1 && inningsComplete(firstScore)) {
      activeInnings = 2;
    }

    const activeScore = activeInnings === 1 ? firstScore : secondScore;
    const complete = inningsComplete(activeScore);
    const openOver = complete ? null : activeScore.openOver;

    response.json({
      id: match.id,
      name: match.name,
      loop: Number(match.current_loop),
      innings: activeInnings,
      score: {
        runs: activeScore.runs,
        wickets: activeScore.wickets,
        legalBalls: activeScore.legalBalls,
        overs: activeScore.overs,
        runRate: activeScore.runRate,
        openOver
      },
      openOver,
      inningsScores: [
        { innings: 1, ...firstScore },
        { innings: 2, ...secondScore }
      ],
      recentBalls,
      latestSeq
    });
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
