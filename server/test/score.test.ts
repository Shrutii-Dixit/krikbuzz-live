import { describe, expect, it } from "vitest";
import { computeScore, getMatchProgress, type ProgressBall } from "../src/matches/score";

function legalBalls(
  count: number,
  innings: 1 | 2 = 1,
  runs = 0
): ProgressBall[] {
  return Array.from({ length: count }, (_, index) => ({
    innings,
    over: Math.floor(index / 6) + 1,
    runs,
    extra: null,
    wicket: false
  }));
}

describe("computeScore", () => {
  it("returns an empty score for no balls", () => {
    expect(computeScore([])).toEqual({
      runs: 0,
      wickets: 0,
      legalBalls: 0,
      overs: "0.0",
      runRate: 0,
      openOver: 1
    });
  });

  it("counts runs from wides but not a legal ball, and starts the over", () => {
    const score = computeScore([
      { runs: 1, extra: "wide", wicket: false },
      { runs: 4, extra: null, wicket: false }
    ]);

    expect(score.runs).toBe(5);
    expect(score.wickets).toBe(0);
    expect(score.legalBalls).toBe(1);
    expect(score.overs).toBe("0.1");
    expect(score.openOver).toBe(2);
  });

  it("counts runs from no-balls but not a legal ball, and starts the over", () => {
    const score = computeScore([
      { runs: 2, extra: "no_ball", wicket: false },
      { runs: 1, extra: "no_ball", wicket: false }
    ]);

    expect(score.runs).toBe(3);
    expect(score.legalBalls).toBe(0);
    expect(score.overs).toBe("0.0");
    expect(score.openOver).toBe(2);
    expect(score.runRate).toBe(0);
  });

  it("counts wickets and runs on legal deliveries", () => {
    const score = computeScore([
      { runs: 0, extra: null, wicket: true },
      { runs: 1, extra: null, wicket: true },
      { runs: 6, extra: null, wicket: false }
    ]);

    expect(score.runs).toBe(7);
    expect(score.wickets).toBe(2);
    expect(score.legalBalls).toBe(3);
    expect(score.overs).toBe("0.3");
    expect(score.openOver).toBe(2);
    expect(score.runRate).toBe(14);
  });

  it("changes over only after six legal balls, ignoring wides and no-balls", () => {
    const balls = [
      { runs: 1, extra: "wide" as const, wicket: false },
      { runs: 1, extra: "no_ball" as const, wicket: false },
      { runs: 1, extra: null, wicket: false },
      { runs: 0, extra: null, wicket: false },
      { runs: 4, extra: null, wicket: false },
      { runs: 0, extra: null, wicket: false },
      { runs: 2, extra: null, wicket: false },
      { runs: 0, extra: null, wicket: false }
    ];

    const afterSixLegal = computeScore(balls.slice(0, 8));
    expect(afterSixLegal.legalBalls).toBe(6);
    expect(afterSixLegal.overs).toBe("1.0");
    expect(afterSixLegal.openOver).toBe(2);
    expect(afterSixLegal.runs).toBe(9);
    expect(afterSixLegal.runRate).toBe(9);

    const afterSevenLegal = computeScore([
      ...balls.slice(0, 8),
      { runs: 6, extra: null, wicket: false }
    ]);
    expect(afterSevenLegal.legalBalls).toBe(7);
    expect(afterSevenLegal.overs).toBe("1.1");
    // One ball of over 2 has been bowled, so over 2 has started and open over is 3.
    expect(afterSevenLegal.openOver).toBe(3);
    expect(afterSevenLegal.runs).toBe(15);
    expect(afterSevenLegal.runRate).toBe(12.86);
  });
});

describe("getMatchProgress open over", () => {
  it("is 1 before the first delivery", () => {
    const progress = getMatchProgress(1, []);
    expect(progress.target).toEqual({ loop: 1, innings: 1, over: 1 });
    expect(progress.activeScore.openOver).toBe(1);
  });

  it("is the next over at the start of an over (12 overs done -> over 13 open)", () => {
    const progress = getMatchProgress(1, legalBalls(72));
    expect(progress.activeScore.overs).toBe("12.0");
    expect(progress.activeScore.openOver).toBe(13);
    expect(progress.target).toEqual({ loop: 1, innings: 1, over: 13 });
  });

  it("moves to the next over mid over (5 balls into over 13 -> over 14 open)", () => {
    const balls: ProgressBall[] = [
      ...legalBalls(72),
      ...Array.from({ length: 5 }, () => ({
        innings: 1 as const,
        over: 13,
        runs: 1,
        extra: null,
        wicket: false
      }))
    ];
    const progress = getMatchProgress(1, balls);
    expect(progress.activeScore.overs).toBe("12.5");
    expect(progress.activeScore.openOver).toBe(14);
    expect(progress.target).toEqual({ loop: 1, innings: 1, over: 14 });
  });

  it("locks over 13 as soon as a wide is bowled in it", () => {
    const balls: ProgressBall[] = [
      ...legalBalls(72),
      { innings: 1, over: 13, runs: 1, extra: "wide", wicket: false }
    ];
    const progress = getMatchProgress(1, balls);
    expect(progress.activeScore.legalBalls).toBe(72);
    expect(progress.activeScore.overs).toBe("12.0");
    expect(progress.activeScore.openOver).toBe(14);
    expect(progress.target).toEqual({ loop: 1, innings: 1, over: 14 });
  });

  it("uses innings 2 over 1 during the last over of innings 1", () => {
    const balls: ProgressBall[] = [
      ...legalBalls(114),
      { innings: 1, over: 20, runs: 1, extra: null, wicket: false }
    ];
    const progress = getMatchProgress(1, balls);
    expect(progress.firstComplete).toBe(false);
    expect(progress.activeInnings).toBe(1);
    expect(progress.activeScore.overs).toBe("19.1");
    expect(progress.activeScore.openOver).toBe(1);
    expect(progress.target).toEqual({ loop: 1, innings: 2, over: 1 });
  });

  it("moves to innings 2 over 1 when innings 1 ends", () => {
    const afterLastBall = getMatchProgress(1, legalBalls(120));
    expect(afterLastBall.firstComplete).toBe(true);
    expect(afterLastBall.activeInnings).toBe(2);
    expect(afterLastBall.secondScore.overs).toBe("0.0");
    expect(afterLastBall.target).toEqual({ loop: 1, innings: 2, over: 1 });

    const allOut = getMatchProgress(1, [
      ...Array.from({ length: 10 }, (_, index) => ({
        innings: 1 as const,
        over: Math.floor(index / 6) + 1,
        runs: 0,
        extra: null,
        wicket: true
      }))
    ]);
    expect(allOut.firstComplete).toBe(true);
    expect(allOut.activeInnings).toBe(2);
    expect(allOut.target).toEqual({ loop: 1, innings: 2, over: 1 });
  });

  it("tracks innings 2 open over and moves to the next loop at the end", () => {
    const midSecond = getMatchProgress(1, [
      ...legalBalls(120, 1),
      ...legalBalls(67, 2) // 11 completed overs + 1 ball
    ]);
    expect(midSecond.activeInnings).toBe(2);
    expect(midSecond.activeScore.overs).toBe("11.1");
    expect(midSecond.target).toEqual({ loop: 1, innings: 2, over: 13 });

    const lastOverSecond = getMatchProgress(1, [
      ...legalBalls(120, 1),
      ...legalBalls(114, 2),
      { innings: 2, over: 20, runs: 0, extra: null, wicket: false }
    ]);
    expect(lastOverSecond.target).toEqual({ loop: 2, innings: 1, over: 1 });

    const complete = getMatchProgress(1, [
      ...legalBalls(120, 1),
      ...legalBalls(120, 2)
    ]);
    expect(complete.secondComplete).toBe(true);
    expect(complete.target).toEqual({ loop: 2, innings: 1, over: 1 });
  });
});
