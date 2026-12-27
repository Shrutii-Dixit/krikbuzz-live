import { formatCricketDelivery } from "./liveScore";
import { playerName } from "./presentation";
import type { Ball } from "./types";

export interface BatterStat {
  batter: string;
  runs: number;
  balls: number;
}

export type CelebrationKind = "four" | "six" | "wicket" | "fifty" | "hundred";

export interface Celebration {
  kind: CelebrationKind;
  batter?: string;
  runs?: number;
  balls?: number;
}

// Wides are not batter runs; a no-ball has one penalty run plus any bat runs.
export function batterRunsFromBall(ball: Ball): number {
  if (ball.extra === "wide") {
    return 0;
  }
  if (ball.extra === "no_ball") {
    return Math.max(0, ball.runs - 1);
  }
  return ball.runs;
}

function ballsFacedFromBall(ball: Ball): number {
  return ball.extra === "wide" ? 0 : 1;
}

// Runs and balls per batter from the stored balls of one loop and innings only.
export function getBatterStats(
  balls: readonly Ball[],
  loop: number,
  innings: number
): Map<string, BatterStat> {
  const stats = new Map<string, BatterStat>();
  for (const ball of balls) {
    if (ball.loop !== loop || ball.innings !== innings) {
      continue;
    }
    const current = stats.get(ball.batter) ?? { batter: ball.batter, runs: 0, balls: 0 };
    current.runs += batterRunsFromBall(ball);
    current.balls += ballsFacedFromBall(ball);
    stats.set(ball.batter, current);
  }
  return stats;
}

// The batter on the latest stored ball of the current loop and innings.
export function currentBatter(
  balls: readonly Ball[],
  loop: number,
  innings: number
): BatterStat | null {
  let latest: Ball | null = null;
  for (const ball of balls) {
    if (ball.loop === loop && ball.innings === innings && (!latest || ball.seq > latest.seq)) {
      latest = ball;
    }
  }
  if (!latest) {
    return null;
  }
  return getBatterStats(balls, loop, innings).get(latest.batter) ?? null;
}

// Latest over's deliveries in this loop and innings, oldest first.
export function latestOverBalls(
  balls: readonly Ball[],
  loop: number,
  innings: number
): { over: number; balls: Ball[] } | null {
  const inningsBalls = balls.filter((ball) => ball.loop === loop && ball.innings === innings);
  if (inningsBalls.length === 0) {
    return null;
  }
  let over = 0;
  for (const ball of inningsBalls) {
    if (ball.over > over) {
      over = ball.over;
    }
  }
  return {
    over,
    balls: inningsBalls.filter((ball) => ball.over === over).sort((a, b) => a.seq - b.seq)
  };
}

// Decides which single celebration applies to a new live ball. Higher priority
// effects replace lower ones so overlays never stack.
export function celebrationForBall(loopBalls: readonly Ball[], ball: Ball): Celebration | null {
  if (ball.wicket) {
    return { kind: "wicket" };
  }

  const sameInnings = loopBalls.filter(
    (item) => item.loop === ball.loop && item.innings === ball.innings
  );
  const alreadyIncluded = sameInnings.some((item) => item.seq === ball.seq);
  const afterBalls = alreadyIncluded ? sameInnings : [...sameInnings, ball];
  const beforeBalls = afterBalls.filter((item) => item.seq !== ball.seq);
  const before = getBatterStats(beforeBalls, ball.loop, ball.innings).get(ball.batter);
  const after = getBatterStats(afterBalls, ball.loop, ball.innings).get(ball.batter);

  const beforeRuns = before?.runs ?? 0;
  const afterRuns = after?.runs ?? 0;
  const afterBallsFaced = after?.balls ?? 0;

  if (beforeRuns < 100 && afterRuns >= 100) {
    return {
      kind: "hundred",
      batter: ball.batter,
      runs: afterRuns,
      balls: afterBallsFaced
    };
  }
  if (beforeRuns < 50 && afterRuns >= 50) {
    return {
      kind: "fifty",
      batter: ball.batter,
      runs: afterRuns,
      balls: afterBallsFaced
    };
  }
  // Use batter runs so a four off a no-ball still counts as a boundary.
  const batRuns = batterRunsFromBall(ball);
  if (batRuns === 6) {
    return { kind: "six" };
  }
  if (batRuns === 4) {
    return { kind: "four" };
  }
  return null;
}

export type BallChipTone = "wicket" | "wide" | "no_ball" | "four" | "six" | "dot" | "runs";

export interface BallChip {
  label: string;
  description: string;
  tone: BallChipTone;
}

// One chip per delivery shown in the "This over" strip.
export function ballChip(ball: Ball): BallChip {
  if (ball.wicket) {
    return { label: "W", description: "Wicket", tone: "wicket" };
  }
  if (ball.extra === "wide") {
    return { label: "WD", description: "Wide", tone: "wide" };
  }
  if (ball.extra === "no_ball") {
    return { label: "NB", description: "No ball", tone: "no_ball" };
  }
  if (ball.runs === 4) {
    return { label: "4", description: "Four", tone: "four" };
  }
  if (ball.runs === 6) {
    return { label: "6", description: "Six", tone: "six" };
  }
  if (ball.runs === 0) {
    return { label: "•", description: "Dot ball", tone: "dot" };
  }
  return {
    label: String(ball.runs),
    description: `${ball.runs} run${ball.runs === 1 ? "" : "s"}`,
    tone: "runs"
  };
}

export function describeBallAnnouncement(ball: Ball): string {
  const delivery = formatCricketDelivery(ball.over, ball.ball);
  const batter = playerName(ball.batter);
  if (ball.wicket) {
    return `Over ${delivery}: wicket for ${batter}.`;
  }
  if (ball.extra === "wide") {
    return `Over ${delivery}: wide, ${ball.runs} run${ball.runs === 1 ? "" : "s"}.`;
  }
  if (ball.extra === "no_ball") {
    return `Over ${delivery}: no ball, ${ball.runs} runs.`;
  }
  if (ball.runs === 4) {
    return `Over ${delivery}: FOUR! ${batter} hits four.`;
  }
  if (ball.runs === 6) {
    return `Over ${delivery}: SIX! ${batter} hits six.`;
  }
  return `Over ${delivery}: ${ball.runs} run${ball.runs === 1 ? "" : "s"} for ${batter}.`;
}
