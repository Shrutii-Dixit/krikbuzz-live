import type { Ball, MatchState } from "./types";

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
  const inningsDone = legalBalls >= 120 || wickets >= 10;
  const openOver = inningsDone ? null : completedOvers + 1;

  return {
    ...previous,
    loop: ball.loop,
    innings: ball.innings,
    score: {
      runs,
      wickets,
      legalBalls,
      overs: `${completedOvers}.${ballsInOver}`,
      runRate,
      openOver
    },
    openOver,
    latestSeq: ball.seq
  };
}
