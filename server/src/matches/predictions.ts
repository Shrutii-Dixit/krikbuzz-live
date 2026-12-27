import { query } from "../db/pool";

export type Bucket = "0-5" | "6-10" | "11+";

export const BUCKETS: readonly Bucket[] = ["0-5", "6-10", "11+"];

export function bucketForRuns(runs: number): Bucket {
  if (runs <= 5) {
    return "0-5";
  }
  if (runs <= 10) {
    return "6-10";
  }
  return "11+";
}

export function bucketIndex(bucket: Bucket): number {
  return bucket === "0-5" ? 0 : bucket === "6-10" ? 1 : 2;
}

// 10 for exact, 3 for an adjacent bucket, otherwise 0.
export function pointsForBucket(predicted: Bucket, actual: Bucket): number {
  if (predicted === actual) {
    return 10;
  }
  return Math.abs(bucketIndex(predicted) - bucketIndex(actual)) === 1 ? 3 : 0;
}

export interface PredictionRow {
  id: number;
  user_id: number;
  match_id: string;
  loop: number;
  innings: number;
  over_number: number;
  bucket: Bucket;
  score: number | null;
  created_at: Date | string;
}

export function toPrediction(row: PredictionRow) {
  return {
    id: Number(row.id),
    userId: Number(row.user_id),
    matchId: row.match_id,
    loop: Number(row.loop),
    innings: Number(row.innings),
    over: Number(row.over_number),
    bucket: row.bucket,
    score: row.score === null ? null : Number(row.score),
    createdAt:
      row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at)
  };
}

export interface LeaderboardEntry {
  rank: number;
  userId: number;
  name: string;
  score: number;
  predictions: number;
  scored: number;
}

interface LeaderboardRow {
  user_id: number;
  name: string;
  score: number;
  predictions: number;
  scored: number;
}

export async function getLeaderboard(matchId: string): Promise<LeaderboardEntry[]> {
  const result = await query<LeaderboardRow>(
    `SELECT
       u.id AS user_id,
       u.name,
       COALESCE(SUM(p.score), 0)::int AS score,
       COUNT(p.id)::int AS predictions,
       COUNT(*) FILTER (WHERE p.score IS NOT NULL)::int AS scored
     FROM predictions p
     JOIN users u ON u.id = p.user_id
     WHERE p.match_id = $1
     GROUP BY u.id, u.name
     ORDER BY score DESC, scored DESC, u.name ASC, u.id ASC`,
    [matchId]
  );

  return result.rows.map((row, index) => ({
    rank: index + 1,
    userId: Number(row.user_id),
    name: row.name,
    score: Number(row.score),
    predictions: Number(row.predictions),
    scored: Number(row.scored)
  }));
}
