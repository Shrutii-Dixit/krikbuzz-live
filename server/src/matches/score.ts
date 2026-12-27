export interface BallLike {
  runs: number;
  extra?: string | null;
  wicket?: boolean;
}

export interface Score {
  runs: number;
  wickets: number;
  legalBalls: number;
  // Cricket notation, e.g. "1.3" means 1 completed over and 3 legal balls.
  overs: string;
  runRate: number;
  // The 1-based over that is currently being bowled (or next).
  openOver: number;
}

// Pure scoring function: everything is derived from the stored balls only.
export function computeScore(balls: readonly BallLike[]): Score {
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;

  for (const ball of balls) {
    runs += ball.runs ?? 0;
    if (ball.wicket) {
      wickets += 1;
    }
    // Wides and no-balls add runs but do not count as legal deliveries.
    if (ball.extra !== "wide" && ball.extra !== "no_ball") {
      legalBalls += 1;
    }
  }

  const completedOvers = Math.floor(legalBalls / 6);
  const ballsInOver = legalBalls % 6;
  const runRate = legalBalls === 0 ? 0 : Number(((runs * 6) / legalBalls).toFixed(2));

  return {
    runs,
    wickets,
    legalBalls,
    overs: `${completedOvers}.${ballsInOver}`,
    runRate,
    openOver: completedOvers + 1
  };
}
