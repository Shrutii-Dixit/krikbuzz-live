import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { query } from "../db/pool";
import { requireAuth } from "../auth/middleware";
import { notifyChatMessage, type ChatMessage } from "./events";
import { moderateText } from "./moderation";
import { checkRateLimit } from "./rateLimit";

export const chatRouter = Router();

const RECENT_MESSAGES_LIMIT = 50;

const chatSchema = z.object({
  text: z.string().trim().min(1).max(200)
});

interface ChatRow {
  id: number;
  match_id: string;
  user_id: number;
  text: string;
  created_at: Date | string;
  name?: string;
}

function handle(fn: (request: Request, response: Response) => Promise<void>) {
  return (request: Request, response: Response, next: NextFunction): void => {
    fn(request, response).catch(next);
  };
}

function toChatMessage(row: ChatRow, fallbackName = ""): ChatMessage {
  return {
    id: Number(row.id),
    matchId: row.match_id,
    userId: Number(row.user_id),
    name: row.name ?? fallbackName,
    text: row.text,
    createdAt:
      row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at)
  };
}

chatRouter.get(
  "/:id/chat",
  handle(async (request, response) => {
    const matchId = String(request.params.id);
    const matchResult = await query<{ id: string }>("SELECT id FROM matches WHERE id = $1", [
      matchId
    ]);
    if (matchResult.rowCount === 0) {
      response.status(404).json({ error: "Match not found" });
      return;
    }

    // Latest 50 first, then reverse so the client renders oldest to newest.
    const result = await query<ChatRow>(
      `SELECT m.id, m.user_id, m.match_id, m.text, m.created_at, u.name
       FROM chat_messages m
       JOIN users u ON u.id = m.user_id
       WHERE m.match_id = $1
       ORDER BY m.id DESC
       LIMIT $2`,
      [matchId, RECENT_MESSAGES_LIMIT]
    );

    const messages = result.rows.map((row) => toChatMessage(row)).reverse();
    response.json({ messages });
  })
);

chatRouter.post(
  "/:id/chat",
  requireAuth,
  handle(async (request, response) => {
    const parsed = chatSchema.safeParse(request.body);
    if (!parsed.success) {
      response.status(400).json({ error: "Message must be 1 to 200 characters" });
      return;
    }

    const user = request.user;
    if (!user) {
      response.status(401).json({ error: "Unauthorized" });
      return;
    }

    const matchId = String(request.params.id);
    const matchResult = await query<{ id: string }>("SELECT id FROM matches WHERE id = $1", [
      matchId
    ]);
    if (matchResult.rowCount === 0) {
      response.status(404).json({ error: "Match not found" });
      return;
    }

    // Limit before moderation so spam cannot burn LLM quota.
    if (!checkRateLimit(user.id)) {
      response.setHeader("Retry-After", "10");
      response
        .status(429)
        .json({ error: "Too many messages. You can send 5 messages every 10 seconds." });
      return;
    }

    const moderation = await moderateText(parsed.data.text);
    if (moderation.blocked) {
      response.status(422).json({ error: "Message blocked by moderation. Please keep chat friendly." });
      return;
    }

    const inserted = await query<ChatRow>(
      `INSERT INTO chat_messages (user_id, match_id, text)
       VALUES ($1, $2, $3)
       RETURNING id, user_id, match_id, text, created_at`,
      [user.id, matchId, parsed.data.text]
    );
    const message = toChatMessage(inserted.rows[0], user.name);

    // Store first, then broadcast.
    notifyChatMessage(message);
    response.json({ message });
  })
);
