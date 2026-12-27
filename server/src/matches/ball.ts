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

export interface BallRow {
  seq: number;
  match_id: string;
  loop: number;
  innings: number;
  over: number;
  ball: number;
  runs: number;
  extra: ExtraType;
  wicket: boolean;
  batter: string;
  bowler: string;
  created_at: Date | string;
}

export function toBall(row: BallRow): Ball {
  return {
    seq: Number(row.seq),
    matchId: row.match_id,
    loop: Number(row.loop),
    innings: Number(row.innings),
    over: Number(row.over),
    ball: Number(row.ball),
    runs: Number(row.runs),
    extra: row.extra,
    wicket: row.wicket,
    batter: row.batter,
    bowler: row.bowler,
    createdAt:
      row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at)
  };
}

export const BALL_COLUMNS = `
  seq, match_id, loop, innings, over_number AS over, ball_number AS ball,
  runs, extra, wicket, batter, bowler, created_at
`;
