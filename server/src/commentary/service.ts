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
  ungroundedNumbers,
  type OverStats
} from "./stats";

type LlmCall = (stats: OverStats) => Promise<string | null>;

export interface CommentaryOptions {
  callLlm?: LlmCall;
  hasWatchers?: () => boolean;
  now?: () => number;
}

// Limit commentary LLM calls to protect the small Groq free quota.
export const COMMENTARY_LLM_MIN_INTERVAL_MS = 2 * 60 * 1000;
let lastCommentaryLlmAttemptAt: number | null = null;

export function resetCommentaryLlmThrottle(): void {
  lastCommentaryLlmAttemptAt = null;
}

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
          "You are a concise cricket commentator for Krikbuzz Live. Write one or two short plain-text sentences about the completed over. Use ONLY numbers that appear verbatim in the provided JSON stats; do not mention balls per over or any other number. Never invent a number, player, record or event. Reply with plain text only."
      },
      { role: "user", content: `Stats: ${JSON.stringify(prompt)}` }
    ],
    // Reasoning models need extra tokens for hidden reasoning before the reply.
    { ...defaultGroqConfig(), maxTokens: 500, temperature: 0.3 }
  );
}

const inFlight = new Map<string, Promise<CommentaryEntry | null>>();

// Runs in the background after an over ends. Template is stored and broadcast at
// once; the AI line then replaces it only when valid and grounded in the stats.
export function generateOverCommentary(
  info: OverEndInfo,
  options: CommentaryOptions = {}
): Promise<CommentaryEntry | null> {
  const key = `${info.matchId}:loop${info.loop}:innings${info.innings}:over${info.over}`;
  const existing = inFlight.get(key);
  if (existing) {
    return existing;
  }

  const task = run(info, options, key).finally(() => {
    inFlight.delete(key);
  });
  inFlight.set(key, task);
  return task;
}

async function run(
  info: OverEndInfo,
  options: CommentaryOptions,
  key: string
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
  console.log(`Commentary accepted for ${key}: source=template`);

  // Save free Groq quota: no watcher or within the 2-minute window keeps template.
  const hasWatchers = options.hasWatchers ?? (() => false);
  if (!hasWatchers()) {
    console.warn(`Commentary LLM skipped for ${key}: no WebSocket watcher; keeping template`);
    return entry;
  }

  const now = options.now ?? Date.now;
  const nowMs = now();
  if (
    lastCommentaryLlmAttemptAt !== null &&
    nowMs - lastCommentaryLlmAttemptAt < COMMENTARY_LLM_MIN_INTERVAL_MS
  ) {
    const waitSeconds = Math.ceil(
      (COMMENTARY_LLM_MIN_INTERVAL_MS - (nowMs - lastCommentaryLlmAttemptAt)) / 1000
    );
    console.warn(
      `Commentary LLM skipped for ${key}: 2-minute limit (${waitSeconds}s left); keeping template`
    );
    return entry;
  }
  lastCommentaryLlmAttemptAt = nowMs;

  const callLlm = options.callLlm ?? callGroqForCommentary;
  let raw: string | null = null;
  try {
    raw = await callLlm(stats);
  } catch (error) {
    console.warn(
      `Commentary AI failed for ${key}: ${error instanceof Error ? error.message : String(error)}`
    );
    raw = null;
  }

  if (raw === null) {
    console.warn(`Commentary AI unavailable for ${key}; keeping template`);
    return entry;
  }

  const cleaned = raw.replace(/\s+/g, " ").trim();
  if (cleaned.length < 5) {
    console.warn(
      `Commentary AI rejected for ${key}: reply too short (${cleaned.length} chars)`
    );
    return entry;
  }
  if (cleaned.length > 400) {
    console.warn(`Commentary AI rejected for ${key}: reply too long (${cleaned.length} chars)`);
    return entry;
  }
  if (cleaned === template) {
    console.warn(`Commentary AI rejected for ${key}: reply matches template`);
    return entry;
  }
  const badNumbers = ungroundedNumbers(cleaned, stats);
  if (badNumbers.length > 0) {
    console.warn(
      `Commentary AI rejected for ${key}: numbers not in ball data (${badNumbers.join(", ")})`
    );
    return entry;
  }

  const updated = await upsertCache(info, cleaned);
  notifyCommentary(updated);
  console.log(`Commentary accepted for ${key}: source=llm`);
  return updated;
}
