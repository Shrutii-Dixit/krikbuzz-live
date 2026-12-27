import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";

const { poolQueryMock, connectMock } = vi.hoisted(() => {
  if (!process.env.JWT_SECRET) {
    process.env.JWT_SECRET = "test-secret";
  }
  return {
    poolQueryMock: vi.fn(),
    connectMock: vi.fn()
  };
});

vi.mock("../src/db/pool", () => ({
  query: (...args: unknown[]) => poolQueryMock(...args),
  getPool: () => ({ connect: connectMock }),
  closePool: vi.fn()
}));

import { app } from "../src/app";
import { signToken } from "../src/auth/tokens";
import {
  bucketForRuns,
  pointsForBucket,
  type Bucket
} from "../src/matches/predictions";
import {
  bowlBall,
  onLeaderboard,
  onOverEnd,
  type OverEndInfo
} from "../src/matches/simulator";

const fanToken = signToken({
  id: 2,
  email: "fan@example.com",
  name: "Fan",
  role: "fan"
});

interface RouteBallRow {
  seq: number;
  match_id: string;
  loop: number;
  innings: number;
  over: number;
  ball: number;
  runs: number;
  extra: string | null;
  wicket: boolean;
  batter: string;
  bowler: string;
  created_at: string;
}

interface RoutePredictionRow {
  id: number;
  user_id: number;
  match_id: string;
  loop: number;
  innings: number;
  over_number: number;
  bucket: Bucket;
  score: number | null;
  created_at: Date;
}

function ballRow(spec: Partial<RouteBallRow> & { seq: number; over: number; ball: number }): RouteBallRow {
  return {
    match_id: "m1",
    loop: 1,
    innings: 1,
    runs: 0,
    extra: null,
    wicket: false,
    batter: "Batter",
    bowler: "Bowler",
    created_at: new Date(1_700_000_000_000 + spec.seq * 1000).toISOString(),
    ...spec
  };
}

function legalOvers(overs: number[], innings = 1, startSeq = 1): RouteBallRow[] {
  const rows: RouteBallRow[] = [];
  let seq = startSeq;
  for (const over of overs) {
    for (let ball = 1; ball <= 6; ball += 1) {
      rows.push(ballRow({ seq: seq++, innings, over, ball, runs: 1 }));
    }
  }
  return rows;
}

function nextSeq(rows: RouteBallRow[]): number {
  return rows.length === 0 ? 1 : rows[rows.length - 1].seq + 1;
}

function makeRouteClient(options: {
  match?: { id: string; name: string; current_loop: number };
  balls?: RouteBallRow[];
  recentBalls?: RouteBallRow[];
  insertResult?: RoutePredictionRow;
  insertError?: unknown;
}) {
  const calls: Array<{ sql: string; params?: unknown[] }> = [];
  const client = {
    release: vi.fn(),
    query: vi.fn(async (sql: string, params?: unknown[]) => {
      calls.push({ sql, params });
      if (/^(BEGIN|COMMIT|ROLLBACK)/.test(sql.trim())) {
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes("FROM matches WHERE id = $1 FOR UPDATE")) {
        return options.match
          ? { rows: [options.match], rowCount: 1 }
          : { rows: [], rowCount: 0 };
      }
      if (sql.includes("FROM matches WHERE id = $1")) {
        return options.match
          ? { rows: [options.match], rowCount: 1 }
          : { rows: [], rowCount: 0 };
      }
      if (sql.includes("FROM balls") && sql.includes("loop = $2") && sql.includes("ORDER BY seq ASC")) {
        const rows = options.balls ?? [];
        return { rows, rowCount: rows.length };
      }
      if (sql.includes("FROM balls") && sql.includes("ORDER BY seq DESC")) {
        const rows = options.recentBalls ?? [];
        return { rows, rowCount: rows.length };
      }
      if (sql.trim().startsWith("INSERT INTO predictions")) {
        if (options.insertError) {
          throw options.insertError;
        }
        return { rows: [options.insertResult], rowCount: 1 };
      }
      throw new Error(`Unhandled SQL in route fake: ${sql}`);
    })
  };
  return { client, calls };
}

const matchRow = { id: "m1", name: "Test match", current_loop: 1 };

describe("prediction scoring rules", () => {
  it("maps over runs (including extras totals) into buckets", () => {
    expect(bucketForRuns(0)).toBe("0-5");
    expect(bucketForRuns(5)).toBe("0-5");
    expect(bucketForRuns(6)).toBe("6-10");
    expect(bucketForRuns(10)).toBe("6-10");
    expect(bucketForRuns(11)).toBe("11+");
    expect(bucketForRuns(25)).toBe("11+");
  });

  it("scores 10 exact, 3 adjacent and 0 otherwise", () => {
    expect(pointsForBucket("0-5", bucketForRuns(3))).toBe(10);
    expect(pointsForBucket("0-5", bucketForRuns(7))).toBe(3);
    expect(pointsForBucket("0-5", bucketForRuns(12))).toBe(0);

    expect(pointsForBucket("6-10", bucketForRuns(2))).toBe(3);
    expect(pointsForBucket("6-10", bucketForRuns(8))).toBe(10);
    expect(pointsForBucket("6-10", bucketForRuns(14))).toBe(3);

    expect(pointsForBucket("11+", bucketForRuns(5))).toBe(0);
    expect(pointsForBucket("11+", bucketForRuns(9))).toBe(3);
    expect(pointsForBucket("11+", bucketForRuns(11))).toBe(10);
  });
});

describe("POST /api/matches/:id/predictions", () => {
  beforeEach(() => {
    connectMock.mockReset();
    poolQueryMock.mockReset();
  });

  it("requires authentication and valid input", async () => {
    const unauth = await request(app)
      .post("/api/matches/m1/predictions")
      .send({ innings: 1, over: 1, bucket: "0-5" });
    expect(unauth.status).toBe(401);
    expect(connectMock).not.toHaveBeenCalled();

    const badBucket = await request(app)
      .post("/api/matches/m1/predictions")
      .set("Authorization", `Bearer ${fanToken}`)
      .send({ innings: 1, over: 1, bucket: "12+" });
    expect(badBucket.status).toBe(400);

    const badOver = await request(app)
      .post("/api/matches/m1/predictions")
      .set("Authorization", `Bearer ${fanToken}`)
      .send({ innings: 1, over: 21, bucket: "0-5" });
    expect(badOver.status).toBe(400);
  });

  it("returns 404 when the match does not exist", async () => {
    const { client } = makeRouteClient({ match: undefined });
    connectMock.mockReturnValue(client);

    const response = await request(app)
      .post("/api/matches/missing/predictions")
      .set("Authorization", `Bearer ${fanToken}`)
      .send({ innings: 1, over: 1, bucket: "0-5" });

    expect(response.status).toBe(404);
    expect(client.release).toHaveBeenCalled();
  });

  it("locks over 13 when 5 balls of over 13 are already bowled (409)", async () => {
    const balls = [
      ...legalOvers(Array.from({ length: 12 }, (_, index) => index + 1)),
    ];
    const seq = nextSeq(balls);
    for (let ball = 1; ball <= 5; ball += 1) {
      balls.push(ballRow({ seq: seq + ball - 1, over: 13, ball, runs: 1 }));
    }

    const { client, calls } = makeRouteClient({ match: matchRow, balls });
    connectMock.mockReturnValue(client);

    const locked = await request(app)
      .post("/api/matches/m1/predictions")
      .set("Authorization", `Bearer ${fanToken}`)
      .send({ innings: 1, over: 13, bucket: "0-5" });

    expect(locked.status).toBe(409);
    expect(calls.some((call) => call.sql.trim().startsWith("INSERT INTO predictions"))).toBe(false);
    expect(calls.some((call) => call.sql.trim() === "ROLLBACK")).toBe(true);
    expect(client.release).toHaveBeenCalled();

    const prediction: RoutePredictionRow = {
      id: 5,
      user_id: 2,
      match_id: "m1",
      loop: 1,
      innings: 1,
      over_number: 14,
      bucket: "6-10",
      score: null,
      created_at: new Date("2026-12-27T10:00:00.000Z")
    };
    const openClient = makeRouteClient({ match: matchRow, balls, insertResult: prediction });
    connectMock.mockReturnValue(openClient.client);

    const open = await request(app)
      .post("/api/matches/m1/predictions")
      .set("Authorization", `Bearer ${fanToken}`)
      .send({ innings: 1, over: 14, bucket: "6-10" });

    expect(open.status).toBe(200);
    expect(open.body.prediction).toEqual({
      id: 5,
      userId: 2,
      matchId: "m1",
      loop: 1,
      innings: 1,
      over: 14,
      bucket: "6-10",
      score: null,
      createdAt: "2026-12-27T10:00:00.000Z"
    });
    const insert = openClient.calls.find((call) => call.sql.trim().startsWith("INSERT INTO predictions"));
    expect(insert?.params).toEqual([2, "m1", 1, 1, 14, "6-10"]);
  });

  it("locks the over when a wide is the first delivery of it", async () => {
    const balls = legalOvers(Array.from({ length: 12 }, (_, index) => index + 1));
    balls.push(
      ballRow({ seq: nextSeq(balls), over: 13, ball: 1, runs: 1, extra: "wide" })
    );

    const { client } = makeRouteClient({ match: matchRow, balls });
    connectMock.mockReturnValue(client);

    const response = await request(app)
      .post("/api/matches/m1/predictions")
      .set("Authorization", `Bearer ${fanToken}`)
      .send({ innings: 1, over: 13, bucket: "0-5" });

    expect(response.status).toBe(409);
  });

  it("opens innings 2 over 1 during the last over of innings 1", async () => {
    const balls = legalOvers(Array.from({ length: 19 }, (_, index) => index + 1));
    balls.push(ballRow({ seq: nextSeq(balls), over: 20, ball: 1, runs: 1 }));

    const wrong = makeRouteClient({ match: matchRow, balls });
    connectMock.mockReturnValue(wrong.client);
    const inInnings1 = await request(app)
      .post("/api/matches/m1/predictions")
      .set("Authorization", `Bearer ${fanToken}`)
      .send({ innings: 1, over: 20, bucket: "0-5" });
    expect(inInnings1.status).toBe(409);

    const right = makeRouteClient({
      match: matchRow,
      balls,
      insertResult: {
        id: 9,
        user_id: 2,
        match_id: "m1",
        loop: 1,
        innings: 2,
        over_number: 1,
        bucket: "11+",
        score: null,
        created_at: new Date("2026-12-27T10:05:00.000Z")
      }
    });
    connectMock.mockReturnValue(right.client);
    const inInnings2 = await request(app)
      .post("/api/matches/m1/predictions")
      .set("Authorization", `Bearer ${fanToken}`)
      .send({ innings: 2, over: 1, bucket: "11+" });
    expect(inInnings2.status).toBe(200);
    expect(inInnings2.body.prediction.innings).toBe(2);
    expect(inInnings2.body.prediction.over).toBe(1);
  });

  it("returns 409 for a duplicate prediction by the same user", async () => {
    const { client, calls } = makeRouteClient({
      match: matchRow,
      balls: [],
      insertError: Object.assign(new Error("duplicate key"), { code: "23505" })
    });
    connectMock.mockReturnValue(client);

    const response = await request(app)
      .post("/api/matches/m1/predictions")
      .set("Authorization", `Bearer ${fanToken}`)
      .send({ innings: 1, over: 1, bucket: "0-5" });

    expect(response.status).toBe(409);
    expect(response.body.error).toMatch(/already predicted/i);
    expect(calls.some((call) => call.sql.trim() === "ROLLBACK")).toBe(true);
    expect(client.release).toHaveBeenCalled();
  });
});

describe("GET /api/matches/:id", () => {
  beforeEach(() => {
    connectMock.mockReset();
  });

  it("returns the next unstarted over mid over (score 12.5 -> open 14)", async () => {
    const balls = legalOvers(Array.from({ length: 12 }, (_, index) => index + 1));
    const seq = nextSeq(balls);
    for (let ball = 1; ball <= 5; ball += 1) {
      balls.push(ballRow({ seq: seq + ball - 1, over: 13, ball, runs: 1 }));
    }

    const { client } = makeRouteClient({
      match: matchRow,
      balls,
      recentBalls: [...balls.slice(-2)].reverse()
    });
    connectMock.mockReturnValue(client);

    const response = await request(app).get("/api/matches/m1");

    expect(response.status).toBe(200);
    expect(response.body.score.overs).toBe("12.5");
    expect(response.body.openOver).toBe(14);
    expect(response.body.score.openOver).toBe(14);
    expect(response.body.nextOver).toEqual({ loop: 1, innings: 1, over: 14 });
    expect(response.body.openInnings).toBe(1);
    // The full current-loop history lets the UI rebuild batter runs after refresh.
    expect(response.body.loopBalls).toHaveLength(balls.length);
    expect(response.body.loopBalls.map((item: { seq: number }) => item.seq)).toEqual(
      balls.map((item) => item.seq)
    );
  });
});

describe("GET /api/matches/:id/leaderboard", () => {
  beforeEach(() => {
    poolQueryMock.mockReset();
  });

  it("returns ranked fans", async () => {
    poolQueryMock
      .mockResolvedValueOnce({ rows: [{ id: "m1" }], rowCount: 1 })
      .mockResolvedValueOnce({
        rows: [
          { user_id: 2, name: "Asha", score: 13, predictions: 2, scored: 2 },
          { user_id: 3, name: "Ben", score: 10, predictions: 1, scored: 1 }
        ],
        rowCount: 2
      });

    const response = await request(app).get("/api/matches/m1/leaderboard");

    expect(response.status).toBe(200);
    expect(response.body).toEqual([
      { rank: 1, userId: 2, name: "Asha", score: 13, predictions: 2, scored: 2 },
      { rank: 2, userId: 3, name: "Ben", score: 10, predictions: 1, scored: 1 }
    ]);
  });

  it("returns 404 for an unknown match", async () => {
    poolQueryMock.mockResolvedValueOnce({ rows: [], rowCount: 0 });

    const response = await request(app).get("/api/matches/missing/leaderboard");
    expect(response.status).toBe(404);
  });
});

interface SimBall {
  seq: number;
  match_id: string;
  loop: number;
  innings: number;
  over_number: number;
  ball_number: number;
  runs: number;
  extra: "wide" | "no_ball" | null;
  wicket: boolean;
  batter: string;
  bowler: string;
  created_at: Date;
}

interface SimPrediction {
  id: number;
  user_id: number;
  match_id: string;
  loop: number;
  innings: number;
  over_number: number;
  bucket: Bucket;
  score: number | null;
  created_at: Date;
}

interface SimState {
  currentLoop: number;
  balls: SimBall[];
  predictions: SimPrediction[];
  nextSeq: number;
  scoringUpdates: Array<{ sql: string; params?: unknown[] }>;
}

function makeSimState(): SimState {
  return { currentLoop: 1, balls: [], predictions: [], nextSeq: 1, scoringUpdates: [] };
}

function seedBall(state: SimState, spec: Partial<SimBall> & { over_number: number; ball_number: number }): void {
  state.balls.push({
    seq: state.nextSeq++,
    match_id: "m1",
    loop: 1,
    innings: 1,
    runs: 0,
    extra: null,
    wicket: false,
    batter: "Batter",
    bowler: "Bowler",
    created_at: new Date(),
    ...spec
  });
}

function seedPrediction(
  state: SimState,
  spec: Partial<SimPrediction> & { id: number; over_number: number; bucket: Bucket; score: number | null }
): void {
  state.predictions.push({
    user_id: spec.id,
    match_id: "m1",
    loop: 1,
    innings: 1,
    created_at: new Date(),
    ...spec
  });
}

function makeSimClient(state: SimState) {
  const query = vi.fn(async (sqlText: string, params: unknown[] = []) => {
    const sql = sqlText.replace(/\s+/g, " ").trim();

    if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") {
      return { rows: [], rowCount: 0 };
    }
    if (sql.includes("FROM matches WHERE id = $1 FOR UPDATE")) {
      if (params[0] !== "m1") {
        return { rows: [], rowCount: 0 };
      }
      return { rows: [{ id: "m1", current_loop: state.currentLoop }], rowCount: 1 };
    }
    if (sql.startsWith("SELECT innings FROM balls")) {
      const rows = state.balls
        .filter((ball) => ball.match_id === params[0] && ball.loop === params[1])
        .sort((a, b) => b.seq - a.seq);
      return { rows: rows.length ? [{ innings: rows[0].innings }] : [], rowCount: rows.length ? 1 : 0 };
    }
    if (sql.includes("COUNT(*)::int AS count FROM balls")) {
      const count = state.balls.filter(
        (ball) => ball.match_id === params[0] && ball.loop === params[1]
      ).length;
      return { rows: [{ count }], rowCount: 1 };
    }
    if (sql.includes("COUNT(*) FILTER (WHERE extra IS NULL)")) {
      const matching = state.balls.filter(
        (ball) =>
          ball.match_id === params[0] && ball.loop === params[1] && ball.innings === params[2]
      );
      return {
        rows: [
          {
            legal: matching.filter((ball) => ball.extra === null).length,
            wickets: matching.filter((ball) => ball.wicket).length
          }
        ],
        rowCount: 1
      };
    }
    if (sql.startsWith("UPDATE matches SET current_loop")) {
      state.currentLoop = Number(params[0]);
      return { rows: [], rowCount: 1 };
    }
    if (sql.startsWith("INSERT INTO balls")) {
      const row: SimBall = {
        seq: state.nextSeq++,
        match_id: String(params[0]),
        loop: Number(params[1]),
        innings: Number(params[2]),
        over_number: Number(params[3]),
        ball_number: Number(params[4]),
        runs: Number(params[5]),
        extra: params[6] as SimBall["extra"],
        wicket: Boolean(params[7]),
        batter: String(params[8]),
        bowler: String(params[9]),
        created_at: params[10] as Date
      };
      state.balls.push(row);
      return {
        rows: [
          {
            ...row,
            over: row.over_number,
            ball: row.ball_number
          }
        ],
        rowCount: 1
      };
    }
    if (sql.includes("COALESCE(SUM(runs), 0)::int AS runs")) {
      const runs = state.balls
        .filter(
          (ball) =>
            ball.match_id === params[0] &&
            ball.loop === params[1] &&
            ball.innings === params[2] &&
            ball.over_number === params[3]
        )
        .reduce((sum, ball) => sum + ball.runs, 0);
      return { rows: [{ runs }], rowCount: 1 };
    }
    if (sql.includes("UPDATE predictions SET score = CASE")) {
      state.scoringUpdates.push({ sql: sqlText, params });
      const [matchId, loop, innings, overNumber, actualBucket, actualIndex] = params as [
        string,
        number,
        number,
        number,
        Bucket,
        number
      ];
      let updated = 0;
      for (const prediction of state.predictions) {
        if (
          prediction.match_id === matchId &&
          prediction.loop === Number(loop) &&
          prediction.innings === Number(innings) &&
          prediction.over_number === Number(overNumber) &&
          prediction.score === null
        ) {
          prediction.score = pointsForBucket(prediction.bucket, actualBucket);
          expect(actualIndex).toBe(
            actualBucket === "0-5" ? 0 : actualBucket === "6-10" ? 1 : 2
          );
          updated += 1;
        }
      }
      return { rows: [], rowCount: updated };
    }
    if (sql.includes("UPDATE predictions SET score = 0")) {
      state.scoringUpdates.push({ sql: sqlText, params });
      let updated = 0;
      for (const prediction of state.predictions) {
        if (
          prediction.match_id === params[0] &&
          prediction.loop === Number(params[1]) &&
          prediction.innings === Number(params[2]) &&
          prediction.score === null
        ) {
          prediction.score = 0;
          updated += 1;
        }
      }
      return { rows: [], rowCount: updated };
    }

    throw new Error(`Unhandled SQL in simulator fake: ${sql}`);
  });

  return { query, release: vi.fn() };
}

function setupSim(state: SimState) {
  const clients: Array<ReturnType<typeof makeSimClient>> = [];
  connectMock.mockImplementation(() => {
    const client = makeSimClient(state);
    clients.push(client);
    return client;
  });
  return clients;
}

describe("over-end prediction scoring", () => {
  beforeEach(() => {
    connectMock.mockReset();
  });

  it("scores exact 10, adjacent 3, far 0 once and notifies leaderboard", async () => {
    const state = makeSimState();
    for (let ball = 1; ball <= 5; ball += 1) {
      seedBall(state, { over_number: 1, ball_number: ball, runs: 2 });
    }
    seedPrediction(state, { id: 1, over_number: 1, bucket: "11+", score: null });
    seedPrediction(state, { id: 2, over_number: 1, bucket: "6-10", score: null });
    seedPrediction(state, { id: 3, over_number: 1, bucket: "0-5", score: null });
    seedPrediction(state, { id: 4, over_number: 1, bucket: "11+", score: 7 });

    const clients = setupSim(state);
    const notified: string[] = [];
    const unsubscribe = onLeaderboard((matchId) => notified.push(matchId));

    try {
      const ball = await bowlBall("m1");

      // Delivery index 5 is a legal 1-run ball: 10 + 1 = 11 runs -> "11+".
      expect(ball).toMatchObject({
        matchId: "m1",
        loop: 1,
        innings: 1,
        over: 1,
        ball: 6,
        runs: 1,
        extra: null
      });
      expect(state.predictions.map((prediction) => prediction.score)).toEqual([10, 3, 0, 7]);
      expect(state.scoringUpdates).toHaveLength(1);
      expect(state.scoringUpdates[0].params).toEqual(["m1", 1, 1, 1, "11+", 2]);
      expect(state.scoringUpdates[0].sql).toContain("score IS NULL");
      expect(notified).toEqual(["m1"]);
      expect(clients[0].release).toHaveBeenCalled();
    } finally {
      unsubscribe();
    }
  });

  it.each(["wide", "no_ball"] as const)(
    "includes %s runs in the over total before scoring",
    async (extra) => {
      const state = makeSimState();
      for (let ball = 1; ball <= 5; ball += 1) {
        seedBall(state, { over_number: 1, ball_number: ball, runs: 1 });
      }
      seedBall(state, { over_number: 1, ball_number: 6, runs: 1, extra });
      seedPrediction(state, { id: 1, over_number: 1, bucket: "6-10", score: null });
      seedPrediction(state, { id: 2, over_number: 1, bucket: "0-5", score: null });

      setupSim(state);
      const unsubscribe = onLeaderboard(() => undefined);
      try {
        // Existing count is 6 (5 legal + 1 extra); delivery index 6 is a legal dot ball.
        // 5 legal runs + 1 extra run + 0 = 6 runs -> "6-10", and legal balls reach 6.
        const ball = await bowlBall("m1");

        expect(ball).toMatchObject({ over: 1, ball: 6, runs: 0, extra: null });
        expect(state.predictions.map((prediction) => prediction.score)).toEqual([10, 3]);
      } finally {
        unsubscribe();
      }
    }
  );

  it("does not end a new over on a no-ball at the start of over 16", async () => {
    const state = makeSimState();
    // 15 complete overs = 90 legal balls, plus 6 earlier extras = 96 deliveries.
    // Delivery index 96 is a simulated no-ball, the first ball of over 16.
    for (let over = 1; over <= 15; over += 1) {
      for (let ball = 1; ball <= 6; ball += 1) {
        seedBall(state, { over_number: over, ball_number: ball, runs: 0 });
      }
    }
    for (let extra = 1; extra <= 6; extra += 1) {
      seedBall(state, { over_number: 15, ball_number: 6, runs: 1, extra: "wide" });
    }
    seedPrediction(state, { id: 1, over_number: 16, bucket: "6-10", score: null });
    seedPrediction(state, { id: 2, over_number: 16, bucket: "0-5", score: null });
    seedPrediction(state, { id: 3, over_number: 16, bucket: "11+", score: null });
    setupSim(state);

    const overEnds: OverEndInfo[] = [];
    const leaderboardNotified: string[] = [];
    const unsubscribeOverEnd = onOverEnd((ended) => overEnds.push(ended));
    const unsubscribeLeaderboard = onLeaderboard((matchId) => leaderboardNotified.push(matchId));

    try {
      const noBall = await bowlBall("m1");
      expect(noBall).toMatchObject({
        loop: 1,
        innings: 1,
        over: 16,
        ball: 1,
        runs: 2,
        extra: "no_ball"
      });
      // The old bug scored predictions and generated commentary here.
      expect(overEnds).toHaveLength(0);
      expect(leaderboardNotified).toEqual([]);
      expect(state.scoringUpdates).toHaveLength(0);
      expect(state.predictions.map((prediction) => prediction.score)).toEqual([null, null, null]);

      // The next six deliveries are legal, so over 16 ends on the sixth one.
      for (let delivery = 0; delivery < 6; delivery += 1) {
        await bowlBall("m1");
      }

      expect(overEnds).toEqual([
        { matchId: "m1", loop: 1, innings: 1, over: 16, ball: 6 }
      ]);
      expect(leaderboardNotified).toEqual(["m1"]);
      // Over 16 runs: 2 (no-ball) + 0 + 2 + 0 + 2 + 2 + 0 = 8 -> "6-10".
      expect(state.scoringUpdates).toHaveLength(1);
      expect(state.predictions.map((prediction) => prediction.score)).toEqual([10, 3, 3]);
    } finally {
      unsubscribeOverEnd();
      unsubscribeLeaderboard();
    }
  });

  it("scores the current over and zeroes never-bowled overs when innings 1 ends all out", async () => {
    const state = makeSimState();

    // Overs 1-2: 12 legal balls with 9 wickets between them.
    for (let ball = 1; ball <= 6; ball += 1) {
      seedBall(state, { over_number: 1, ball_number: ball, wicket: true });
    }
    for (let ball = 1; ball <= 3; ball += 1) {
      seedBall(state, { over_number: 2, ball_number: ball, wicket: true });
    }
    for (let ball = 4; ball <= 6; ball += 1) {
      seedBall(state, { over_number: 2, ball_number: ball });
    }

    // Over 3: 3 legal balls (1, 2, 3 runs) plus a wide (1 run). Total 16 deliveries.
    seedBall(state, { over_number: 3, ball_number: 1, runs: 1 });
    seedBall(state, { over_number: 3, ball_number: 2, runs: 2 });
    seedBall(state, { over_number: 3, ball_number: 3, runs: 3 });
    seedBall(state, { over_number: 3, ball_number: 4, runs: 1, extra: "wide" });

    // Delivery index 16 is a wicket: 10th wicket ends the innings mid-over.
    seedPrediction(state, { id: 1, over_number: 3, bucket: "6-10", score: null });
    seedPrediction(state, { id: 2, over_number: 3, bucket: "0-5", score: null });
    seedPrediction(state, { id: 3, over_number: 4, bucket: "0-5", score: null });

    setupSim(state);
    const notified: string[] = [];
    const unsubscribe = onLeaderboard((matchId) => notified.push(matchId));

    try {
      const ball = await bowlBall("m1");

      expect(ball).toMatchObject({ innings: 1, over: 3, ball: 4, runs: 0, wicket: true });
      // Over 3 total = 1 + 2 + 3 + 1 (wide) + 0 = 7 -> "6-10".
      expect(state.predictions.map((prediction) => prediction.score)).toEqual([10, 3, 0]);
      expect(state.scoringUpdates).toHaveLength(2);
      expect(state.scoringUpdates[0].params).toEqual(["m1", 1, 1, 3, "6-10", 1]);
      expect(notified).toEqual(["m1"]);
    } finally {
      unsubscribe();
    }
  });
});
