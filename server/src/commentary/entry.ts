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

export interface CommentaryRow {
  id: number;
  match_id: string;
  loop: number;
  innings: number;
  over_number: number;
  ball_number: number;
  text: string;
  created_at: Date | string;
}

export function toCommentaryEntry(row: CommentaryRow): CommentaryEntry {
  return {
    id: Number(row.id),
    matchId: row.match_id,
    loop: Number(row.loop),
    innings: Number(row.innings),
    over: Number(row.over_number),
    ball: Number(row.ball_number),
    text: row.text,
    createdAt:
      row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at)
  };
}
