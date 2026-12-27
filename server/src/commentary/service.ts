import { query } from "../db/pool";
import { callGroq, defaultGroqConfig } from "../ai/groq";
import { BALL_COLUMNS, toBall, type BallRow } from "../matches/ball";
import type { OverEndInfo } from "../matches/simulator";
import {
  toCommentaryEntry,
  type CommentaryEntry,
  type CommentaryRow
} from "./entry";
import { notifyCommentary } from "./events";
import {
  buildTemplateCommentary,
  computeOverStats,
  hasOnlyGroundedNumbers,
  type OverStats
} from "./stats";

type LlmCall = (stats: OverStats) => Promise<string | null>;

const COMMENTARY_COLUMNS = `
  id, match_id, loop, innings, over_number, ball_number, text, created_at
`;

async function findCached(info: OverEndInfo): Promise<CommentaryEntry | null> {
  const result = await query<CommentaryRow>(
    `SELECT ${COMMENTARY_COLUMNS}
     FROM commentary_cache
     WHERE match_id = $1 AND loop = $2 AND innings = $3 AND over_number = $4
     ORDER BY id DESC
     LIMIT 1`,
    [info.matchId, info.loop, info.innings, info.over]
  );
  return result.rows[0] ? toCommentaryEntry(result.rows[0]) : null;
}

async function upsertCache(info: OverEndInfo, text: string): Promise<CommentaryEntry> {
  const result = await query<CommentaryRow>(
    `INSERT INTO commentary_cache (match_id, loop, innings, over_number, ball_number, text)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (match_id, loop, innings, over_number, ball_number)
     DO UPDATE SET text = EXCLUDED.text
     RETURNING ${COMMENTARY_COLUMNS}`,
    [info.matchId, info.loop, info.innings, info.over, info.ball, text]
  );
  return toCommentaryEntry(result.rows[0]);
}

async function callGroqForCommentary(stats: OverStats): Promise<string | null> {
  const prompt = {
    matchId: stats.matchId,
    loop: stats.loop,
    innings: stats.innings,
    over: stats.over,
    overRuns: stats.overRuns,
    overWickets: stats.overWickets,
    fours: stats.fours,
    sixes: stats.sixes,
    score: stats.score
  };
  return callGroq(
    [
      {
        role: "system",
        content:
          "You are a concise cricket commentator for Krikbuzz Live. Write one or two short plain-text sentences about the completed over. Use ONLY the numbers in the provided JSON stats. Never invent a number, player, record or event. Reply with plain text only."
      },
      { role: "user", content: `Stats: ${JSON.stringify(prompt)}` }
    ],
    { ...defaultGroqConfig(), maxTokens: 100, temperature: 0.3 }
  );
}

const inFlight = new Map<string, Promise<CommentaryEntry | null>>();

// Runs in the background after an over ends. Template is stored and broadcast at
// once; the AI line then replaces it only when valid and grounded in the stats.
export function generateOverCommentary(
  info: OverEndInfo,
  options: { callLlm?: LlmCall } = {}
): Promise<CommentaryEntry | null> {
  const key = `${info.matchId}:${info.loop}:${info.innings}:${info.over}`;
  const existing = inFlight.get(key);
  if (existing) {
    return existing;
  }

  const task = run(info, options).finally(() => {
    inFlight.delete(key);
  });
  inFlight.set(key, task);
  return task;
}

async function run(
  info: OverEndInfo,
  options: { callLlm?: LlmCall }
): Promise<CommentaryEntry | null> {
  const cached = await findCached(info);
  if (cached) {
    return cached;
  }

  const ballsResult = await query<BallRow>(
    `SELECT ${BALL_COLUMNS}
     FROM balls
     WHERE match_id = $1 AND loop = $2 AND innings = $3 AND over_number <= $4
     ORDER BY seq ASC`,
    [info.matchId, info.loop, info.innings, info.over]
  );
  const inningsBalls = ballsResult.rows.map(toBall);
  const stats = computeOverStats(
    info.matchId,
    info.loop,
    info.innings,
    info.over,
    inningsBalls
  );
  if (!stats) {
    return null;
  }

  const template = buildTemplateCommentary(stats);
  const entry = await upsertCache(info, template);
  notifyCommentary(entry);

  const callLlm = options.callLlm ?? callGroqForCommentary;
  let raw: string | null = null;
  try {
    raw = await callLlm(stats);
  } catch {
    raw = null;
  }

  const cleaned = raw ? raw.replace(/\s+/g, " ").trim() : "";
  if (
    cleaned.length >= 5 &&
    cleaned.length <= 400 &&
    cleaned !== template &&
    hasOnlyGroundedNumbers(cleaned, stats)
  ) {
    const updated = await upsertCache(info, cleaned);
    notifyCommentary(updated);
    return updated;
  }

  return entry;
}
