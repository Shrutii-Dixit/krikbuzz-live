import { describe, expect, it } from "vitest";
import { applyBallToMatch, formatCricketDelivery } from "./liveScore";
import type { Ball, MatchState } from "./types";

function makeBall(overrides: Partial<Ball> = {}): Ball {
  return {
    seq: 1,
    matchId: "demo",
    loop: 1,
    innings: 1,
    over: 1,
    ball: 1,
    runs: 0,
    extra: null,
    wicket: false,
    batter: "Rohan",
    bowler: "Zaheer",
    createdAt: new Date(1_700_000_000_000).toISOString(),
    ...overrides
  };
}

function makeMatch(overrides: Partial<MatchState> = {}): MatchState {
  return {
    id: "demo",
    name: "Demo",
    loop: 1,
    innings: 1,
    openOver: 1,
    openInnings: 1,
    nextOver: { loop: 1, innings: 1, over: 1 },
    score: {
      runs: 0,
      wickets: 0,
      legalBalls: 0,
      overs: "0.0",
      runRate: 0,
      openOver: 1
    },
    ...overrides
  };
}

describe("formatCricketDelivery", () => {
  it("shows cricket notation while stored overs stay 1-based", () => {
    expect(formatCricketDelivery(13, 5)).toBe("12.5");
    expect(formatCricketDelivery(1, 1)).toBe("0.1");
    expect(formatCricketDelivery(20, 6)).toBe("19.6");
  });
});

describe("applyBallToMatch open over", () => {
  it("moves open over to N+1 after the first ball of over 13", () => {
    const previous = makeMatch({
      score: {
        runs: 60,
        wickets: 2,
        legalBalls: 72,
        overs: "12.0",
        runRate: 5,
        openOver: 13
      },
      openOver: 13,
      nextOver: { loop: 1, innings: 1, over: 13 }
    });

    const next = applyBallToMatch(previous, makeBall({ over: 13, ball: 1, runs: 1 }));

    expect(next.score.overs).toBe("12.1");
    expect(next.score.openOver).toBe(14);
    expect(next.openOver).toBe(14);
    expect(next.nextOver).toEqual({ loop: 1, innings: 1, over: 14 });
  });

  it("keeps open over at 14 with 5 balls bowled in over 13 (score 12.5)", () => {
    const previous = makeMatch({
      score: {
        runs: 65,
        wickets: 2,
        legalBalls: 76,
        overs: "12.4",
        runRate: 5.13,
        openOver: 14
      },
      openOver: 14,
      nextOver: { loop: 1, innings: 1, over: 14 }
    });

    const ball = makeBall({ over: 13, ball: 5, runs: 1 });
    const next = applyBallToMatch(previous, ball);

    expect(formatCricketDelivery(ball.over, ball.ball)).toBe("12.5");
    expect(next.score.overs).toBe("12.5");
    expect(next.score.openOver).toBe(14);
    expect(next.nextOver).toEqual({ loop: 1, innings: 1, over: 14 });
  });

  it("locks the over when the first delivery is a wide", () => {
    const previous = makeMatch({
      score: {
        runs: 60,
        wickets: 2,
        legalBalls: 72,
        overs: "12.0",
        runRate: 5,
        openOver: 13
      },
      openOver: 13,
      nextOver: { loop: 1, innings: 1, over: 13 }
    });

    const next = applyBallToMatch(
      previous,
      makeBall({ over: 13, ball: 1, runs: 1, extra: "wide" })
    );

    expect(next.score.runs).toBe(61);
    expect(next.score.legalBalls).toBe(72);
    expect(next.score.overs).toBe("12.0");
    expect(next.nextOver).toEqual({ loop: 1, innings: 1, over: 14 });
  });

  it("moves to innings 2 over 1 during the last over of innings 1", () => {
    const previous = makeMatch({
      score: {
        runs: 150,
        wickets: 4,
        legalBalls: 114,
        overs: "19.0",
        runRate: 7.89,
        openOver: 20
      },
      openOver: 20,
      nextOver: { loop: 1, innings: 1, over: 20 }
    });

    const next = applyBallToMatch(previous, makeBall({ over: 20, ball: 1, runs: 1 }));

    expect(next.innings).toBe(1);
    expect(next.score.overs).toBe("19.1");
    expect(next.openInnings).toBe(2);
    expect(next.openOver).toBe(1);
    expect(next.nextOver).toEqual({ loop: 1, innings: 2, over: 1 });
  });

  it("moves to the next loop after the last ball of innings 2", () => {
    const previous = makeMatch({
      innings: 2,
      score: {
        runs: 140,
        wickets: 6,
        legalBalls: 119,
        overs: "19.5",
        runRate: 7.06,
        openOver: 1
      },
      openOver: 1,
      nextOver: { loop: 2, innings: 1, over: 1 }
    });

    const last = applyBallToMatch(previous, makeBall({ innings: 2, over: 20, ball: 6, runs: 2 }));
    expect(last.nextOver).toEqual({ loop: 2, innings: 1, over: 1 });

    const newLoop = applyBallToMatch(last, makeBall({ seq: 2, loop: 2, innings: 1, over: 1, runs: 4 }));
    expect(newLoop.score.runs).toBe(4);
    expect(newLoop.score.wickets).toBe(0);
    expect(newLoop.score.overs).toBe("0.1");
    expect(newLoop.nextOver).toEqual({ loop: 2, innings: 1, over: 2 });
  });

  it("keeps current-loop balls without duplicates and resets them on a new loop", () => {
    const first = makeBall({ seq: 1, runs: 4 });
    const second = makeBall({ seq: 2, ball: 2, runs: 1 });
    const previous = makeMatch({ loopBalls: [first] });

    const withSecond = applyBallToMatch(previous, second);
    expect(withSecond.loopBalls?.map((ball) => ball.seq)).toEqual([1, 2]);

    // Replayed duplicate must not be stored twice.
    const duplicate = applyBallToMatch(withSecond, second);
    expect(duplicate.loopBalls?.map((ball) => ball.seq)).toEqual([1, 2]);

    const newLoopBall = makeBall({ seq: 3, loop: 2, runs: 6 });
    const newLoop = applyBallToMatch(duplicate, newLoopBall);
    expect(newLoop.loopBalls?.map((ball) => ball.seq)).toEqual([3]);
  });
});
