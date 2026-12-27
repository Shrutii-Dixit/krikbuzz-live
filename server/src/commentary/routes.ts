import { Router, type NextFunction, type Request, type Response } from "express";
import { query } from "../db/pool";
import {
  toCommentaryEntry,
  type CommentaryRow
} from "./entry";

export const commentaryRouter = Router();

const RECENT_COMMENTARY_LIMIT = 20;

function handle(fn: (request: Request, response: Response) => Promise<void>) {
  return (request: Request, response: Response, next: NextFunction): void => {
    fn(request, response).catch(next);
  };
}

commentaryRouter.get(
  "/:id/commentary",
  handle(async (request, response) => {
    const matchId = String(request.params.id);
    const matchResult = await query<{ id: string }>("SELECT id FROM matches WHERE id = $1", [
      matchId
    ]);
    if (matchResult.rowCount === 0) {
      response.status(404).json({ error: "Match not found" });
      return;
    }

    const result = await query<CommentaryRow>(
      `SELECT id, match_id, loop, innings, over_number, ball_number, text, created_at
       FROM commentary_cache
       WHERE match_id = $1
       ORDER BY id DESC
       LIMIT $2`,
      [matchId, RECENT_COMMENTARY_LIMIT]
    );

    const commentary = result.rows.map(toCommentaryEntry).reverse();
    response.json({ commentary });
  })
);
