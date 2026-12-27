import { describe, expect, it } from "vitest";
import {
  AWAY_TEAM,
  HOME_TEAM,
  describeOpenTarget,
  matchTitle,
  playerName,
  targetKey,
  teamForInnings,
  teamShortName
} from "./presentation";

describe("fictional teams and players", () => {
  it("uses invented team names with short codes", () => {
    expect(HOME_TEAM).not.toBe(AWAY_TEAM);
    expect(matchTitle()).toBe(`${HOME_TEAM} vs ${AWAY_TEAM}`);
    expect(teamForInnings(1)).toBe(HOME_TEAM);
    expect(teamForInnings(2)).toBe(AWAY_TEAM);
    expect(teamShortName(HOME_TEAM)).toBe("MM");
    expect(teamShortName(AWAY_TEAM)).toBe("NN");
  });

  it("maps stored player keys to fictional full names and keeps unknown names", () => {
    expect(playerName("Rohan")).toBe("Rohan Rane");
    expect(playerName("Zaheer")).toBe("Zaheer Zariwala");
    expect(playerName("Guest Player")).toBe("Guest Player");
  });
});

describe("describeOpenTarget", () => {
  it("shows the next loop at loop end so header and prediction panel agree", () => {
    expect(describeOpenTarget({ loop: 2, innings: 1, over: 1 }, 1)).toBe("Next loop Over 1");
  });

  it("labels normal innings and overs", () => {
    expect(describeOpenTarget({ loop: 1, innings: 1, over: 14 }, 1)).toBe(
      "1st innings Over 14"
    );
    expect(describeOpenTarget({ loop: 1, innings: 2, over: 1 }, 1)).toBe(
      "2nd innings Over 1"
    );
  });

  it("builds stable target keys", () => {
    expect(targetKey({ loop: 1, innings: 2, over: 5 })).toBe("1:2:5");
    expect(targetKey(null)).toBeNull();
  });
});
