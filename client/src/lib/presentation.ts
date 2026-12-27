import type { OpenTarget } from "./types";

// Fictional teams and players only: no real logos, photos or real cricketers.
export const HOME_TEAM = "Malabar Monsoon";
export const AWAY_TEAM = "Nilgiri Nomads";

const PLAYER_NAMES: Record<string, string> = {
  Rohan: "Rohan Rane",
  Aarav: "Aarav Athavale",
  Vikram: "Vikram Vaidya",
  Sameer: "Sameer Sane",
  Dev: "Dev Deshmukh",
  Kiran: "Kiran Kulkarni",
  Arjun: "Arjun Apte",
  Nikhil: "Nikhil Naik",
  Rahul: "Rahul Raut",
  Manav: "Manav Mane",
  Ishaan: "Ishaan Iyer",
  Zaheer: "Zaheer Zariwala",
  Kabir: "Kabir Kamat",
  Imran: "Imran Inamdar",
  Yuvraj: "Yuvraj Yeshwant",
  Dhruv: "Dhruv Dandekar",
  Ravi: "Ravi Rane"
};

export function playerName(name: string): string {
  return PLAYER_NAMES[name] ?? name;
}

export function teamForInnings(innings: number): string {
  return innings === 1 ? HOME_TEAM : AWAY_TEAM;
}

export function teamShortName(team: string): string {
  return team
    .split(" ")
    .map((word) => word[0])
    .join("")
    .toUpperCase();
}

export function matchTitle(): string {
  return `${HOME_TEAM} vs ${AWAY_TEAM}`;
}

// Shared by the sticky header and the prediction panel so loop-end text agrees.
export function describeOpenTarget(target: OpenTarget, currentLoop: number): string {
  if (target.loop > currentLoop) {
    return `Next loop Over ${target.over}`;
  }
  return `${target.innings === 1 ? "1st" : "2nd"} innings Over ${target.over}`;
}

export function targetKey(target: OpenTarget | null): string | null {
  return target ? `${target.loop}:${target.innings}:${target.over}` : null;
}
