export type ExtraType = "wide" | "no_ball" | null;

export type Bucket = "0-5" | "6-10" | "11+";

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
  // Set by the server for balls replayed from the database after a reconnect.
  replayed?: boolean;
}

export interface Score {
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  openOver: number | null;
}

export interface OpenTarget {
  loop: number;
  innings: 1 | 2;
  over: number;
}

export interface MatchState {
  id: string;
  name: string;
  loop: number;
  innings: number;
  score: Score;
  openOver: number | null;
  openInnings?: number;
  nextOver?: OpenTarget | null;
  inningsScores?: Array<{ innings: number } & Score>;
  loopBalls?: Ball[];
  recentBalls?: Ball[];
  latestSeq?: number;
}

export interface LeaderboardEntry {
  rank: number;
  userId: number;
  name: string;
  score: number;
  predictions: number;
  scored: number;
}

export interface LeaderboardMessage {
  type: "leaderboard";
  matchId: string;
  leaderboard: LeaderboardEntry[];
}

export interface AuthUser {
  id: number;
  email: string;
  name: string;
  role: "fan" | "admin";
}

export interface AuthState {
  token: string;
  user: AuthUser;
}

export interface ChatMessage {
  id: number;
  matchId: string;
  userId: number;
  name: string;
  text: string;
  createdAt: string;
}

export interface ChatMessageWs {
  type: "chat";
  message: ChatMessage;
}

export interface CommentaryEntry {
  id: number;
  matchId: string;
  loop: number;
  innings: number;
  over: number;
  ball: number;
  text: string;
  createdAt: string;
}

export interface CommentaryWsMessage {
  type: "commentary";
  matchId: string;
  commentary: CommentaryEntry;
}

export interface Prediction {
  id: number;
  userId: number;
  matchId: string;
  loop: number;
  innings: number;
  over: number;
  bucket: Bucket;
  score: number | null;
  createdAt: string;
}
