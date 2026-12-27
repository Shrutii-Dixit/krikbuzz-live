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
  // Next over that has not started. A delivery in over N moves this to N + 1.
  openOver: number;
}

export interface ProgressBall extends BallLike {
  innings: number;
  over: number;
}

export interface OpenTarget {
  loop: number;
  innings: 1 | 2;
  over: number;
}

export interface MatchProgress {
  firstScore: Score;
  secondScore: Score;
  firstComplete: boolean;
  secondComplete: boolean;
  activeInnings: 1 | 2;
  activeScore: Score;
  target: OpenTarget;
}

// Pure scoring function: everything is derived from the stored balls only.
export function computeScore(balls: readonly BallLike[]): Score {
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  let over = 1;
  let legalInOver = 0;
  let deliveryInOver = false;

  for (const ball of balls) {
    runs += ball.runs ?? 0;
    if (ball.wicket) {
      wickets += 1;
    }
    // Wides and no-balls add runs but do not count as legal deliveries.
    if (ball.extra !== "wide" && ball.extra !== "no_ball") {
      legalBalls += 1;
      legalInOver += 1;
    }
    deliveryInOver = true;
    if (legalInOver === 6) {
      over += 1;
      legalInOver = 0;
      deliveryInOver = false;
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
    // Extras do not advance legal balls, so track whether the current over has begun.
    openOver: deliveryInOver ? over + 1 : over
  };
}

export function inningsComplete(score: Pick<Score, "legalBalls" | "wickets">): boolean {
  return score.legalBalls >= 120 || score.wickets >= 10;
}

// Progress for one loop. Balls must belong to the same loop and be in seq order.
export function getMatchProgress(loop: number, balls: readonly ProgressBall[]): MatchProgress {
  const firstBalls = balls.filter((ball) => ball.innings === 1);
  const secondBalls = balls.filter((ball) => ball.innings === 2);
  const firstScore = computeScore(firstBalls);
  const secondScore = computeScore(secondBalls);
  const firstComplete = inningsComplete(firstScore);
  const secondComplete = inningsComplete(secondScore);

  let target: OpenTarget;
  if (!firstComplete) {
    const last = firstBalls[firstBalls.length - 1];
    if (!last) {
      target = { loop, innings: 1, over: 1 };
    } else if (last.over >= 20) {
      // During the last over of innings 1, the next over is innings 2 over 1.
      target = { loop, innings: 2, over: 1 };
    } else {
      target = { loop, innings: 1, over: last.over + 1 };
    }
  } else if (!secondComplete) {
    const last = secondBalls[secondBalls.length - 1];
    if (!last) {
      target = { loop, innings: 2, over: 1 };
    } else if (last.over >= 20) {
      target = { loop: loop + 1, innings: 1, over: 1 };
    } else {
      target = { loop, innings: 2, over: last.over + 1 };
    }
  } else {
    target = { loop: loop + 1, innings: 1, over: 1 };
  }

  const activeInnings: 1 | 2 = firstComplete ? 2 : 1;
  const activeBase = activeInnings === 1 ? firstScore : secondScore;
  return {
    firstScore,
    secondScore,
    firstComplete,
    secondComplete,
    activeInnings,
    // Keep openOver as the next over that has not started, including across innings/loops.
    activeScore: { ...activeBase, openOver: target.over },
    target
  };
}
