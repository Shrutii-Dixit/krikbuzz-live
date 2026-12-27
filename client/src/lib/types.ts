export type ExtraType = "wide" | "no_ball" | null;

export interface Ball {
  seq: number;
  matchId: string;
  loop: number;
  innings: number;
  over: number;
  ball: number;
  runs: number;
  extra: ExtraType;
  wicket: boolean;
  batter: string;
  bowler: string;
  createdAt: string;
}

export interface BallMessage extends Ball {
  type: "ball";
}

export interface Score {
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  openOver: number | null;
}

export interface MatchState {
  id: string;
  name: string;
  loop: number;
  innings: number;
  score: Score;
  openOver: number | null;
  inningsScores?: Array<{ innings: number } & Score>;
  recentBalls?: Ball[];
  latestSeq?: number;
}
