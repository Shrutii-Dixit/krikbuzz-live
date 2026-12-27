import { randomUUID } from "node:crypto";
import { getPool, query } from "../db/pool";
import { BALL_COLUMNS, toBall, type Ball, type BallRow, type ExtraType } from "./ball";
import { bucketForRuns, bucketIndex } from "./predictions";

type BallListener = (ball: Ball) => void;
type LeaderboardListener = (matchId: string) => void;
export interface OverEndInfo {
  matchId: string;
  loop: number;
  innings: number;
  over: number;
  ball: number;
}
type OverEndListener = (info: OverEndInfo) => void;
const ballListeners = new Set<BallListener>();
const leaderboardListeners = new Set<LeaderboardListener>();
const overEndListeners = new Set<OverEndListener>();

// The WebSocket hub subscribes here; called only after the ball is committed.
export function onBall(listener: BallListener): () => void {
  ballListeners.add(listener);
  return () => {
    ballListeners.delete(listener);
  };
}

export function onLeaderboard(listener: LeaderboardListener): () => void {
  leaderboardListeners.add(listener);
  return () => {
    leaderboardListeners.delete(listener);
  };
}

export function onOverEnd(listener: OverEndListener): () => void {
  overEndListeners.add(listener);
  return () => {
    overEndListeners.delete(listener);
  };
}

function notifyBall(ball: Ball): void {
  for (const listener of ballListeners) {
    try {
      listener(ball);
    } catch (error) {
      console.error("Ball listener error:", error instanceof Error ? error.message : error);
    }
  }
}

function notifyLeaderboard(matchId: string): void {
  for (const listener of leaderboardListeners) {
    try {
      listener(matchId);
    } catch (error) {
      console.error("Leaderboard listener error:", error instanceof Error ? error.message : error);
    }
  }
}

function notifyOverEnd(info: OverEndInfo): void {
  for (const listener of overEndListeners) {
    try {
      listener(info);
    } catch (error) {
      console.error("Over-end listener error:", error instanceof Error ? error.message : error);
    }
  }
}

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
         (match_id, loop, innings, over_number, ball_number, runs, extra, wicket, batter, bowler, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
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
        bowler,
        // Use the app server clock so clients can measure delivery delay without DB clock skew.
        new Date()
      ]
    );

    const isLegalDelivery = outcome.extra === null;
    const settledLegal = legal + (isLegalDelivery ? 1 : 0);
    const settledWickets = wickets + (outcome.wicket ? 1 : 0);
    const inningsEnded = settledLegal >= MAX_LEGAL_BALLS || settledWickets >= MAX_WICKETS;
    // A wide/no-ball at the start of an over leaves the legal-ball count on a
    // multiple of 6, so only a legal sixth ball (or the innings ending) ends the over.
    const overEnded =
      inningsEnded || (isLegalDelivery && settledLegal > 0 && settledLegal % 6 === 0);

    if (overEnded) {
      // Score predictions in the same transaction as the ball that ended the over.
      const runsResult = await client.query<{ runs: number }>(
        `SELECT COALESCE(SUM(runs), 0)::int AS runs
         FROM balls
         WHERE match_id = $1 AND loop = $2 AND innings = $3 AND over_number = $4`,
        [matchId, loop, innings, over]
      );
      const actualBucket = bucketForRuns(Number(runsResult.rows[0]?.runs ?? 0));
      await client.query(
        `UPDATE predictions
         SET score = CASE
           WHEN bucket = $5 THEN 10
           WHEN ABS(CASE bucket WHEN '0-5' THEN 0 WHEN '6-10' THEN 1 ELSE 2 END - $6) = 1 THEN 3
           ELSE 0
         END
         WHERE match_id = $1 AND loop = $2 AND innings = $3 AND over_number = $4
           AND score IS NULL`,
        [matchId, loop, innings, over, actualBucket, bucketIndex(actualBucket)]
      );

      if (inningsEnded) {
        // Predictions for overs that will never be bowled after an early all-out.
        await client.query(
          `UPDATE predictions SET score = 0
           WHERE match_id = $1 AND loop = $2 AND innings = $3 AND score IS NULL`,
          [matchId, loop, innings]
        );
      }
    }

    const ball = toBall(inserted.rows[0]);
    await client.query("COMMIT");
    // Store first, then notify the hub; a ball seen by anyone is always replayable.
    notifyBall(ball);
    if (overEnded) {
      notifyLeaderboard(matchId);
      // Listeners kick off background work (commentary); they must not await here.
      notifyOverEnd({ matchId, loop, innings, over, ball: ball.ball });
    }
    return ball;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

const LOCK_RETRY_MS = 3000;

export interface SimulatorHandle {
  pause: () => Promise<void>;
  resume: () => Promise<void>;
  stop: () => Promise<void>;
  isPaused: () => boolean;
  isRunning: () => boolean;
}

// Runs the looping simulator only while this instance holds the database lease.
// A table lease works through Neon's pooled connections; a dead instance's lease expires.
// pause() stops timers, waits for any in-flight query, and releases the lease so an
// idle server sends no database traffic; resume() acquires the lease again immediately.
export async function createSimulator(
  matchId = "demo",
  intervalMs = 2500
): Promise<SimulatorHandle> {
  let stopped = false;
  let paused = false;
  let hasLease = false;
  let activeTimer: NodeJS.Timeout | null = null;
  let retryTimer: NodeJS.Timeout | null = null;
  let acquireInFlight: Promise<void> | null = null;
  let tickInFlight: Promise<void> | null = null;
  let waitingLogged = false;
  let lastLockErrorAt = 0;

  const holder = `${process.pid}-${randomUUID()}`;
  const leaseTtlMs = Math.max(10_000, intervalMs * 3 + 2000);

  const clearLoop = (): void => {
    if (activeTimer) {
      clearTimeout(activeTimer);
      activeTimer = null;
    }
  };

  const clearRetry = (): void => {
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
  };

  const clearTimers = (): void => {
    clearLoop();
    clearRetry();
  };

  const scheduleRetry = (delay = LOCK_RETRY_MS): void => {
    if (stopped || paused || retryTimer) {
      return;
    }
    retryTimer = setTimeout(() => {
      retryTimer = null;
      if (!stopped && !paused) {
        void acquireLease();
      }
    }, delay);
  };

  const releaseLease = async (): Promise<void> => {
    await query("DELETE FROM simulator_locks WHERE match_id = $1 AND holder = $2", [
      matchId,
      holder
    ]);
  };

  const loseLease = (): void => {
    if (!hasLease) {
      return;
    }
    hasLease = false;
    waitingLogged = false;
    clearLoop();
    if (!stopped && !paused) {
      console.warn("Simulator lease lost; retrying");
      scheduleRetry(1000);
    }
  };

  const renewLease = async (): Promise<boolean> => {
    try {
      const result = await query(
        `UPDATE simulator_locks
         SET expires_at = NOW() + ($3 * INTERVAL '1 millisecond')
         WHERE match_id = $1 AND holder = $2
         RETURNING match_id`,
        [matchId, holder, leaseTtlMs]
      );
      if (result.rowCount === 0) {
        loseLease();
        return false;
      }
      return !stopped && !paused;
    } catch {
      loseLease();
      return false;
    }
  };

  const scheduleTick = (delay: number): void => {
    if (stopped || paused || !hasLease || activeTimer) {
      return;
    }
    // Keep starts close to every 2.5s even if a query takes a little time.
    activeTimer = setTimeout(() => {
      activeTimer = null;
      runTick();
    }, Math.max(0, delay));
  };

  const tick = async (): Promise<void> => {
    if (stopped || paused || !hasLease) {
      return;
    }
    const startedAt = Date.now();
    try {
      // Confirm the lease before every ball so an expired holder never writes.
      if (!(await renewLease())) {
        return;
      }
      // The idle pause may have started while the lease renewal was in flight.
      if (stopped || paused || !hasLease) {
        return;
      }
      await bowlBall(matchId);
    } catch (error) {
      console.error(`Simulator error: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (stopped || paused || !hasLease) {
      return;
    }
    scheduleTick(Math.max(0, intervalMs - (Date.now() - startedAt)));
  };

  const runTick = (): void => {
    if (stopped || paused || !hasLease || tickInFlight) {
      return;
    }
    let tracked: Promise<void>;
    tracked = tick()
      .catch((error: unknown) => {
        console.error(
          `Simulator tick failed: ${error instanceof Error ? error.message : String(error)}`
        );
      })
      .finally(() => {
        if (tickInFlight === tracked) {
          tickInFlight = null;
        }
      });
    tickInFlight = tracked;
  };

  const acquireLease = async (): Promise<void> => {
    if (stopped || paused || hasLease || acquireInFlight) {
      return;
    }
    const attempt = (async () => {
      try {
        const result = await query(
          `INSERT INTO simulator_locks (match_id, holder, expires_at)
           VALUES ($1, $2, NOW() + ($3 * INTERVAL '1 millisecond'))
           ON CONFLICT (match_id) DO UPDATE
             SET holder = EXCLUDED.holder, expires_at = EXCLUDED.expires_at
           WHERE simulator_locks.expires_at <= NOW()
              OR simulator_locks.holder = EXCLUDED.holder
           RETURNING holder`,
          [matchId, holder, leaseTtlMs]
        );

        if (result.rowCount === 0) {
          if (!waitingLogged) {
            console.log("Simulator waiting for another instance to release the lease");
            waitingLogged = true;
          }
          scheduleRetry();
          return;
        }

        if (stopped || paused) {
          // The pause/shutdown began while the lease query was in flight.
          await releaseLease().catch(() => undefined);
          return;
        }

        hasLease = true;
        waitingLogged = false;
        console.log(`Simulator active for ${matchId} (lease acquired)`);
        scheduleTick(0);
      } catch (error) {
        if (!stopped && !paused) {
          const now = Date.now();
          if (now - lastLockErrorAt > 15000) {
            lastLockErrorAt = now;
            console.error(
              `Simulator lease attempt failed: ${error instanceof Error ? error.message : String(error)}`
            );
          }
          scheduleRetry();
        }
      }
    })();
    acquireInFlight = attempt;
    try {
      await attempt;
    } finally {
      if (acquireInFlight === attempt) {
        acquireInFlight = null;
      }
    }
  };

  const deactivate = async (): Promise<void> => {
    clearTimers();
    const hadLease = hasLease;
    hasLease = false;
    if (acquireInFlight) {
      await acquireInFlight.catch(() => undefined);
    }
    if (tickInFlight) {
      await tickInFlight.catch(() => undefined);
    }
    if (hadLease) {
      await releaseLease().catch(() => undefined);
    }
  };

  await acquireLease();

  return {
    async pause() {
      if (stopped || paused) {
        return;
      }
      paused = true;
      await deactivate();
    },
    async resume() {
      if (stopped || !paused) {
        return;
      }
      paused = false;
      await acquireLease();
    },
    async stop() {
      if (stopped) {
        return;
      }
      stopped = true;
      paused = true;
      await deactivate();
    },
    isPaused() {
      return paused;
    },
    isRunning() {
      return !stopped && !paused && hasLease;
    }
  };
}

// Backwards-compatible helper: starts the simulator and returns its stop function.
export async function startSimulator(
  matchId = "demo",
  intervalMs = 2500
): Promise<() => Promise<void>> {
  const simulator = await createSimulator(matchId, intervalMs);
  return () => simulator.stop();
}
