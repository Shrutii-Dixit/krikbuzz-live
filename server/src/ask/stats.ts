import { plural } from "../lib/plural";
import type { Ball } from "../matches/ball";
import { getMatchProgress, inningsComplete, type ProgressBall } from "../matches/score";
import type { QuestionType } from "./classifier";

export interface MatchStats {
  matchId: string;
  matchName: string;
  loop: number;
  latestSeq: number;
  innings: 1 | 2;
  progress: ReturnType<typeof getMatchProgress>;
  boundaries: { fours: number; sixes: number };
  extras: { wides: number; noBalls: number };
  lastOver: { over: number; runs: number; wickets: number } | null;
}

export const REFUSAL_ANSWER =
  "I can only answer questions about this match's stored score and stats, and I can't answer that one. Try asking about the score, run rate, boundaries, extras, balls left, the last over or the target.";

export function buildMatchStats(
  match: { id: string; name: string; current_loop: number },
  balls: readonly Ball[]
): MatchStats {
  const loop = Number(match.current_loop);
  const progressBalls: readonly ProgressBall[] = balls;
  const progress = getMatchProgress(loop, progressBalls);
  const activeInnings = progress.activeInnings;
  const inningsBalls = balls.filter((ball) => ball.innings === activeInnings);

  const fours = inningsBalls.filter((ball) => ball.runs === 4 && ball.extra === null).length;
  const sixes = inningsBalls.filter((ball) => ball.runs === 6 && ball.extra === null).length;
  const wides = inningsBalls.filter((ball) => ball.extra === "wide").length;
  const noBalls = inningsBalls.filter((ball) => ball.extra === "no_ball").length;

  let lastOver: MatchStats["lastOver"] = null;
  if (inningsBalls.length > 0) {
    const overNumber = Math.max(...inningsBalls.map((ball) => ball.over));
    const overBalls = inningsBalls.filter((ball) => ball.over === overNumber);
    lastOver = {
      over: overNumber,
      runs: overBalls.reduce((sum, ball) => sum + ball.runs, 0),
      wickets: overBalls.filter((ball) => ball.wicket).length
    };
  }

  return {
    matchId: match.id,
    matchName: match.name,
    loop,
    latestSeq: balls.length > 0 ? balls[balls.length - 1].seq : 0,
    innings: activeInnings,
    progress,
    boundaries: { fours, sixes },
    extras: { wides, noBalls },
    lastOver
  };
}

// Every number in these answers is computed from stored balls in code.
export function answerQuestion(type: QuestionType, stats: MatchStats): string {
  const { activeScore, firstScore, secondScore } = stats.progress;
  const inningsLabel = stats.innings === 1 ? "1st innings" : "2nd innings";

  switch (type) {
    case "score":
      return `Current score (${inningsLabel}): ${activeScore.runs}/${activeScore.wickets} after ${activeScore.overs} overs. Run rate: ${activeScore.runRate}.`;
    case "summary":
      return `After ${activeScore.overs} overs, the score is ${activeScore.runs}/${activeScore.wickets} at a run rate of ${activeScore.runRate}. This innings has ${plural(stats.boundaries.fours, "four")} and ${plural(stats.boundaries.sixes, "six")}.`;
    case "run_rate":
      return `The current run rate is ${activeScore.runRate} runs per over (${activeScore.runs} runs from ${activeScore.legalBalls} legal balls).`;
    case "innings_scores":
      return `1st innings: ${firstScore.runs}/${firstScore.wickets} in ${firstScore.overs} overs. 2nd innings: ${secondScore.runs}/${secondScore.wickets} in ${secondScore.overs} overs.`;
    case "boundaries":
      return `This innings has ${plural(stats.boundaries.fours, "four")} and ${plural(stats.boundaries.sixes, "six")}.`;
    case "extras":
      return `This innings has ${plural(stats.extras.wides, "wide")} and ${plural(stats.extras.noBalls, "no-ball")}.`;
    case "balls_left": {
      if (inningsComplete(activeScore)) {
        return "This innings is complete.";
      }
      const remaining = Math.max(0, 120 - activeScore.legalBalls);
      const remainingOvers = Math.floor(remaining / 6);
      const extraBalls = remaining % 6;
      return `There ${remaining === 1 ? "is" : "are"} ${plural(remaining, "legal ball")} left (${remainingOvers}.${extraBalls} overs) in this innings.`;
    }
    case "last_over":
      if (!stats.lastOver) {
        return "No balls have been bowled in this innings yet.";
      }
      return `In over ${stats.lastOver.over}, there have been ${plural(stats.lastOver.runs, "run")} and ${plural(stats.lastOver.wickets, "wicket")} so far.`;
    case "target":
      if (!stats.progress.firstComplete) {
        return "The first innings is not complete yet, so there is no target.";
      }
      return `The target is ${firstScore.runs + 1} runs.`;
  }
}
