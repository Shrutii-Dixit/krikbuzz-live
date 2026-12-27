import { getPool } from "../db/pool";
import { BALL_COLUMNS, toBall, type Ball, type BallRow, type ExtraType } from "./ball";

// Fixed seed: every loop starts from delivery index 0 and produces the same match.
const SEED = 0x9e3779b9;
const MAX_LEGAL_BALLS = 20 * 6;
const MAX_WICKETS = 10;

const BATTERS = [
  "Rohan",
  "Aarav",
  "Vikram",
  "Sameer",
  "Dev",
  "Kiran",
  "Arjun",
  "Nikhil",
  "Rahul",
  "Manav",
  "Ishaan"
];
const BOWLERS = ["Zaheer", "Kabir", "Imran", "Yuvraj", "Dhruv", "Ravi"];

export interface DeliveryOutcome {
  runs: number;
  extra: ExtraType;
  wicket: boolean;
}

// Stateless deterministic PRNG: outcome depends only on the delivery index in the loop.
function randomAt(index: number, salt: number): number {
  let value = SEED ^ Math.imul(index + 1, 0x6d2b79f5) ^ Math.imul(salt + 1, 0x9e3779b1);
  value = Math.imul(value ^ (value >>> 15), value | 1);
  value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
  return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
}

export function simulateDelivery(deliveryIndex: number): DeliveryOutcome {
  const extraRoll = randomAt(deliveryIndex, 1);
  if (extraRoll < 0.05) {
    return { runs: 1, extra: "wide", wicket: false };
  }
  if (extraRoll < 0.08) {
    const batRoll = randomAt(deliveryIndex, 2);
    const batRuns = batRoll < 0.55 ? 0 : batRoll < 0.8 ? 1 : batRoll < 0.92 ? 2 : 4;
    return { runs: 1 + batRuns, extra: "no_ball", wicket: false };
  }

  if (randomAt(deliveryIndex, 3) < 0.04) {
    return { runs: 0, extra: null, wicket: true };
  }

  const runRoll = randomAt(deliveryIndex, 4);
  const runs =
    runRoll < 0.35 ? 0 : runRoll < 0.65 ? 1 : runRoll < 0.8 ? 2 : runRoll < 0.83 ? 3 : runRoll < 0.95 ? 4 : 6;
  return { runs, extra: null, wicket: false };
}

// Serialize writes in this process; the transaction row lock also protects the match row.
let writeChain: Promise<unknown> = Promise.resolve();

export function bowlBall(matchId: string): Promise<Ball | null> {
  const next = writeChain.then(
    () => bowlOnce(matchId),
    () => bowlOnce(matchId)
  );
  writeChain = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

interface MatchRow {
  id: string;
  current_loop: number;
}

async function bowlOnce(matchId: string): Promise<Ball | null> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const matchResult = await client.query<MatchRow>(
      "SELECT id, current_loop FROM matches WHERE id = $1 FOR UPDATE",
      [matchId]
    );
    if (matchResult.rowCount === 0) {
      await client.query("ROLLBACK");
      return null;
    }

    let loop = Number(matchResult.rows[0].current_loop);
    const lastBall = await client.query<{ innings: number }>(
      `SELECT innings FROM balls
       WHERE match_id = $1 AND loop = $2
       ORDER BY seq DESC LIMIT 1`,
      [matchId, loop]
    );
    let innings = lastBall.rowCount ? Number(lastBall.rows[0].innings) : 1;

    const countResult = await client.query<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM balls WHERE match_id = $1 AND loop = $2",
      [matchId, loop]
    );
    let deliveryIndex = Number(countResult.rows[0].count);

    const stateResult = await client.query<{ legal: number; wickets: number }>(
      `SELECT
         COUNT(*) FILTER (WHERE extra IS NULL)::int AS legal,
         COUNT(*) FILTER (WHERE wicket)::int AS wickets
       FROM balls
       WHERE match_id = $1 AND loop = $2 AND innings = $3`,
      [matchId, loop, innings]
    );
    let legal = Number(stateResult.rows[0].legal);
    let wickets = Number(stateResult.rows[0].wickets);

    const inningsComplete = legal >= MAX_LEGAL_BALLS || wickets >= MAX_WICKETS;
    if (inningsComplete) {
      if (innings === 1) {
        innings = 2;
        legal = 0;
        wickets = 0;
      } else {
        loop += 1;
        innings = 1;
        legal = 0;
        wickets = 0;
        deliveryIndex = 0;
        await client.query("UPDATE matches SET current_loop = $1 WHERE id = $2", [loop, matchId]);
      }
    }

    const over = Math.floor(legal / 6) + 1;
    const ballNumber = (legal % 6) + 1;
    const outcome = simulateDelivery(deliveryIndex);
    const batter = BATTERS[Math.min(wickets, BATTERS.length - 1)];
    const bowler = BOWLERS[(over - 1) % BOWLERS.length];

    const inserted = await client.query<BallRow>(
      `INSERT INTO balls
         (match_id, loop, innings, over_number, ball_number, runs, extra, wicket, batter, bowler)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING ${BALL_COLUMNS}`,
      [
        matchId,
        loop,
        innings,
        over,
        ballNumber,
        outcome.runs,
        outcome.extra,
        outcome.wicket,
        batter,
        bowler
      ]
    );

    await client.query("COMMIT");
    return toBall(inserted.rows[0]);
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

let simulatorRunning = false;

export function startSimulator(matchId = "demo", intervalMs = 2500): () => void {
  if (simulatorRunning) {
    return () => undefined;
  }
  simulatorRunning = true;

  let stopped = false;
  let timer: NodeJS.Timeout | null = null;

  const tick = async (): Promise<void> => {
    const startedAt = Date.now();
    try {
      await bowlBall(matchId);
    } catch (error) {
      console.error(`Simulator error: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (!stopped) {
      // Keep starts close to every 2.5s even if a query takes a little time.
      timer = setTimeout(tick, Math.max(0, intervalMs - (Date.now() - startedAt)));
    }
  };

  timer = setTimeout(tick, 0);

  return () => {
    stopped = true;
    simulatorRunning = false;
    if (timer) {
      clearTimeout(timer);
    }
  };
}
