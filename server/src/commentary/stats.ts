import { plural } from "../lib/plural";
import { computeScore } from "../matches/score";

export interface OverStatsBall {
  runs: number;
  extra?: string | null;
  wicket?: boolean;
  over: number;
}

export interface OverStats {
  matchId: string;
  loop: number;
  innings: number;
  over: number;
  overRuns: number;
  overWickets: number;
  fours: number;
  sixes: number;
  score: {
    runs: number;
    wickets: number;
    legalBalls: number;
    overs: string;
    runRate: number;
  };
}

// Everything here comes from stored balls of this innings up to the completed over.
export function computeOverStats(
  matchId: string,
  loop: number,
  innings: number,
  over: number,
  inningsBalls: readonly OverStatsBall[]
): OverStats | null {
  const overBalls = inningsBalls.filter((ball) => ball.over === over);
  if (overBalls.length === 0) {
    return null;
  }

  const score = computeScore(inningsBalls);
  return {
    matchId,
    loop,
    innings,
    over,
    overRuns: overBalls.reduce((sum, ball) => sum + ball.runs, 0),
    overWickets: overBalls.filter((ball) => ball.wicket).length,
    fours: overBalls.filter((ball) => ball.runs === 4 && !ball.extra).length,
    sixes: overBalls.filter((ball) => ball.runs === 6 && !ball.extra).length,
    score: {
      runs: score.runs,
      wickets: score.wickets,
      legalBalls: score.legalBalls,
      overs: score.overs,
      runRate: score.runRate
    }
  };
}

export function buildTemplateCommentary(stats: OverStats): string {
  const inningsLabel = stats.innings === 1 ? "1st innings" : "2nd innings";
  return (
    `Over ${stats.over}: ${plural(stats.overRuns, "run")}, ` +
    `${plural(stats.overWickets, "wicket")}, ${plural(stats.fours, "four")}, ` +
    `${plural(stats.sixes, "six")}. ${inningsLabel}: ` +
    `${stats.score.runs}/${stats.score.wickets} after ${stats.score.overs} overs.`
  );
}

function allowedNumberTokens(stats: OverStats): Set<string> {
  const values: Array<number | string> = [
    stats.over,
    stats.innings,
    stats.overRuns,
    stats.overWickets,
    stats.fours,
    stats.sixes,
    stats.score.runs,
    stats.score.wickets,
    stats.score.legalBalls,
    Math.floor(stats.score.legalBalls / 6),
    stats.score.legalBalls % 6,
    stats.score.runRate,
    stats.score.overs
  ];
  const tokens = new Set<string>();
  for (const value of values) {
    tokens.add(typeof value === "number" ? String(value) : value);
    if (typeof value === "number") {
      tokens.add(String(Number(value.toFixed(2))));
    }
  }
  return tokens;
}

// Numbers in an AI line that do not appear in the stored ball stats.
export function ungroundedNumbers(text: string, stats: OverStats): string[] {
  const allowed = allowedNumberTokens(stats);
  const allowedNumeric = new Set(
    Array.from(allowed)
      .map((token) => Number(token))
      .filter((value) => !Number.isNaN(value))
  );
  const tokens = text.match(/\d+(?:\.\d+)?/g) ?? [];
  return tokens.filter((token) => {
    if (allowed.has(token)) {
      return false;
    }
    const numeric = Number(token);
    return Number.isNaN(numeric) || !allowedNumeric.has(numeric);
  });
}

// Rejects AI lines containing any number that is not in the stored ball stats.
export function hasOnlyGroundedNumbers(text: string, stats: OverStats): boolean {
  return ungroundedNumbers(text, stats).length === 0;
}
