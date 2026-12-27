import { describe, expect, it } from "vitest";
import {
  ballChip,
  batterRunsFromBall,
  celebrationForBall,
  currentBatter,
  describeBallAnnouncement,
  getBatterStats,
  latestOverBalls
} from "./matchStats";
import type { Ball } from "./types";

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

describe("batter runs", () => {
  it("credits bat runs only, excluding wides and the no-ball penalty", () => {
    expect(batterRunsFromBall(makeBall({ runs: 4 }))).toBe(4);
    expect(batterRunsFromBall(makeBall({ runs: 1, extra: "wide" }))).toBe(0);
    expect(batterRunsFromBall(makeBall({ runs: 1, extra: "no_ball" }))).toBe(0);
    expect(batterRunsFromBall(makeBall({ runs: 5, extra: "no_ball" }))).toBe(4);
  });

  it("sums runs and balls per batter for the current loop and innings only", () => {
    const balls = [
      makeBall({ seq: 1, runs: 4 }),
      makeBall({ seq: 2, runs: 0 }),
      makeBall({ seq: 3, runs: 1, extra: "wide" }),
      makeBall({ seq: 4, runs: 5, extra: "no_ball" }),
      makeBall({ seq: 5, runs: 2 }),
      makeBall({ seq: 6, runs: 6, batter: "Aarav" }),
      makeBall({ seq: 7, runs: 6, loop: 2 }),
      makeBall({ seq: 8, runs: 6, innings: 2 })
    ];

    const stats = getBatterStats(balls, 1, 1);
    expect(stats.get("Rohan")).toEqual({ batter: "Rohan", runs: 10, balls: 4 });
    expect(stats.get("Aarav")).toEqual({ batter: "Aarav", runs: 6, balls: 1 });
  });

  it("returns the latest batter of the current loop and innings", () => {
    const balls = [
      makeBall({ seq: 1, batter: "Rohan", runs: 4 }),
      makeBall({ seq: 2, batter: "Aarav", runs: 1 }),
      makeBall({ seq: 3, batter: "Vikram", runs: 6, innings: 2 }),
      makeBall({ seq: 4, batter: "Kiran", runs: 6, loop: 2 })
    ];

    expect(currentBatter(balls, 1, 1)).toEqual({ batter: "Aarav", runs: 1, balls: 1 });
    expect(currentBatter(balls, 1, 2)).toEqual({ batter: "Vikram", runs: 6, balls: 1 });
    expect(currentBatter([], 1, 1)).toBeNull();
  });
});

describe("latestOverBalls", () => {
  it("returns only the latest over of the current loop and innings", () => {
    const balls = [
      makeBall({ seq: 1, over: 1, ball: 6, runs: 1 }),
      makeBall({ seq: 2, over: 2, ball: 2, runs: 4 }),
      makeBall({ seq: 3, over: 2, ball: 1, runs: 0 }),
      makeBall({ seq: 4, over: 2, ball: 1, runs: 6, innings: 2 }),
      makeBall({ seq: 5, over: 2, ball: 1, runs: 6, loop: 2 })
    ];

    const latest = latestOverBalls(balls, 1, 1);
    expect(latest?.over).toBe(2);
    // Chips are shown oldest first (seq 2 is ball 1, seq 3 is ball 2).
    expect(latest?.balls.map((item) => item.seq)).toEqual([2, 3]);
    expect(latestOverBalls(balls, 3, 1)).toBeNull();
  });
});

describe("ballChip", () => {
  it("gives distinct labels and tones for key deliveries", () => {
    expect(ballChip(makeBall({ runs: 4 }))).toMatchObject({ label: "4", tone: "four" });
    expect(ballChip(makeBall({ runs: 6 }))).toMatchObject({ label: "6", tone: "six" });
    expect(ballChip(makeBall({ wicket: true }))).toMatchObject({ label: "W", tone: "wicket" });
    expect(ballChip(makeBall({ runs: 1, extra: "wide" }))).toMatchObject({
      label: "WD",
      tone: "wide"
    });
    expect(ballChip(makeBall({ runs: 1, extra: "no_ball" }))).toMatchObject({
      label: "NB",
      tone: "no_ball"
    });
    expect(ballChip(makeBall({ runs: 0 }))).toMatchObject({ label: "•", tone: "dot" });
    expect(ballChip(makeBall({ runs: 2 }))).toMatchObject({ label: "2", tone: "runs" });
  });
});

describe("celebrationForBall", () => {
  it("celebrates fours and sixes, and never celebrates wides", () => {
    expect(celebrationForBall([], makeBall({ runs: 4 }))).toEqual({ kind: "four" });
    expect(celebrationForBall([], makeBall({ runs: 6 }))).toEqual({ kind: "six" });
    expect(celebrationForBall([], makeBall({ runs: 1, extra: "wide" }))).toBeNull();
    expect(celebrationForBall([], makeBall({ runs: 2 }))).toBeNull();
  });

  it("treats a boundary off a no-ball as a four", () => {
    const ball = makeBall({ runs: 5, extra: "no_ball" });
    expect(celebrationForBall([ball], ball)).toEqual({ kind: "four" });
  });

  it("gives wickets priority and never returns fireworks", () => {
    const ball = makeBall({ runs: 4, wicket: true });
    expect(celebrationForBall([ball], ball)).toEqual({ kind: "wicket" });
  });

  it("detects a fifty exactly once, whether the ball is already in the loop list or not", () => {
    const fours = Array.from({ length: 12 }, (_, index) =>
      makeBall({ seq: index + 1, ball: (index % 6) + 1, runs: 4 })
    );
    const fiftyBall = makeBall({ seq: 13, over: 3, ball: 1, runs: 2 });

    const notYetStored = celebrationForBall(fours, fiftyBall);
    expect(notYetStored).toEqual({ kind: "fifty", batter: "Rohan", runs: 50, balls: 13 });

    const alreadyStored = celebrationForBall([...fours, fiftyBall], fiftyBall);
    expect(alreadyStored).toEqual({ kind: "fifty", batter: "Rohan", runs: 50, balls: 13 });
  });

  it("does not celebrate fifty again after the batter has passed it", () => {
    const fours = Array.from({ length: 13 }, (_, index) =>
      makeBall({ seq: index + 1, runs: 4 })
    );
    const nextFour = makeBall({ seq: 14, runs: 4 });
    expect(celebrationForBall([...fours, nextFour], nextFour)).toEqual({ kind: "four" });
  });

  it("gives a hundred bigger priority than four or six", () => {
    const fours = Array.from({ length: 24 }, (_, index) =>
      makeBall({ seq: index + 1, runs: 4 })
    );
    const hundredBall = makeBall({ seq: 25, runs: 6 });
    expect(celebrationForBall([...fours, hundredBall], hundredBall)).toEqual({
      kind: "hundred",
      batter: "Rohan",
      runs: 102,
      balls: 25
    });
  });

  it("ignores runs from other loops or innings for milestones", () => {
    const oldRuns = Array.from({ length: 15 }, (_, index) =>
      makeBall({ seq: index + 1, loop: 2, runs: 4 })
    );
    const ball = makeBall({ seq: 20, loop: 1, runs: 6 });
    expect(celebrationForBall([...oldRuns, ball], ball)).toEqual({ kind: "six" });
  });
});

describe("describeBallAnnouncement", () => {
  it("builds readable live announcements", () => {
    expect(describeBallAnnouncement(makeBall({ over: 2, ball: 3, runs: 4 }))).toBe(
      "Over 1.3: FOUR! Rohan Rane hits four."
    );
    expect(describeBallAnnouncement(makeBall({ over: 1, ball: 1, wicket: true }))).toBe(
      "Over 0.1: wicket for Rohan Rane."
    );
  });
});
