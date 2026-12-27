import { describe, expect, it } from "vitest";
import { computeScore } from "../src/matches/score";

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

  it("counts runs from wides but not a legal ball", () => {
    const score = computeScore([
      { runs: 1, extra: "wide", wicket: false },
      { runs: 4, extra: null, wicket: false }
    ]);

    expect(score.runs).toBe(5);
    expect(score.wickets).toBe(0);
    expect(score.legalBalls).toBe(1);
    expect(score.overs).toBe("0.1");
    expect(score.openOver).toBe(1);
  });

  it("counts runs from no-balls but not a legal ball", () => {
    const score = computeScore([
      { runs: 2, extra: "no_ball", wicket: false },
      { runs: 1, extra: "no_ball", wicket: false }
    ]);

    expect(score.runs).toBe(3);
    expect(score.legalBalls).toBe(0);
    expect(score.overs).toBe("0.0");
    expect(score.openOver).toBe(1);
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
    expect(afterSevenLegal.openOver).toBe(2);
    expect(afterSevenLegal.runs).toBe(15);
    expect(afterSevenLegal.runRate).toBe(12.86);
  });
});
