import type { Ball, MatchState, OpenTarget, Score } from "./types";

export function formatCricketDelivery(over: number, ball: number): string {
  // Stored over is 1-based; cricket notation is completed overs + ball in over.
  return `${over - 1}.${ball}`;
}

function targetAfterBall(ball: Ball, score: Score): OpenTarget {
  const inningsDone = score.legalBalls >= 120 || score.wickets >= 10;
  if (ball.innings === 1) {
    if (inningsDone || ball.over >= 20) {
      return { loop: ball.loop, innings: 2, over: 1 };
    }
    return { loop: ball.loop, innings: 1, over: ball.over + 1 };
  }

  if (inningsDone || ball.over >= 20) {
    return { loop: ball.loop + 1, innings: 1, over: 1 };
  }
  return { loop: ball.loop, innings: 2, over: ball.over + 1 };
}

// Mirrors the server's scoring rules so the scoreboard can update from one live ball.
export function applyBallToMatch(previous: MatchState, ball: Ball): MatchState {
  const sameInnings = previous.loop === ball.loop && previous.innings === ball.innings;
  const base = sameInnings
    ? previous.score
    : { runs: 0, wickets: 0, legalBalls: 0, overs: "0.0", runRate: 0, openOver: 1 };

  const runs = base.runs + ball.runs;
  const wickets = base.wickets + (ball.wicket ? 1 : 0);
  const isIllegal = ball.extra === "wide" || ball.extra === "no_ball";
  const legalBalls = base.legalBalls + (isIllegal ? 0 : 1);
  const completedOvers = Math.floor(legalBalls / 6);
  const ballsInOver = legalBalls % 6;
  const runRate = legalBalls === 0 ? 0 : Number(((runs * 6) / legalBalls).toFixed(2));
  const scoreBeforeTarget: Score = {
    runs,
    wickets,
    legalBalls,
    overs: `${completedOvers}.${ballsInOver}`,
    runRate,
    openOver: null
  };
  const target = targetAfterBall(ball, scoreBeforeTarget);
  const score: Score = { ...scoreBeforeTarget, openOver: target.over };

  // Keep the current loop's stored balls for batter runs and "This over" after live updates.
  const sameLoop = previous.loop === ball.loop;
  const previousLoopBalls = sameLoop ? previous.loopBalls ?? [] : [];
  const loopBalls = previousLoopBalls.some((item) => item.seq === ball.seq)
    ? previousLoopBalls
    : [...previousLoopBalls, ball];

  return {
    ...previous,
    loop: ball.loop,
    innings: ball.innings,
    score,
    openInnings: target.innings,
    openOver: target.over,
    nextOver: target,
    loopBalls,
    latestSeq: ball.seq
  };
}
