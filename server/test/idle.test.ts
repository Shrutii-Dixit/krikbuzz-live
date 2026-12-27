import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";

const { poolQueryMock, connectMock, closePoolMock } = vi.hoisted(() => {
  if (!process.env.JWT_SECRET) {
    process.env.JWT_SECRET = "test-secret";
  }
  return {
    poolQueryMock: vi.fn(),
    connectMock: vi.fn(),
    closePoolMock: vi.fn()
  };
});

vi.mock("../src/db/pool", () => ({
  query: (...args: unknown[]) => poolQueryMock(...args),
  getPool: () => ({ connect: connectMock }),
  closePool: (...args: unknown[]) => closePoolMock(...args)
}));

import { createApp } from "../src/app";
import { createIdleController, type IdleController } from "../src/runtime/idle";
import { createSimulator } from "../src/matches/simulator";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function idleSpy(): IdleController & {
  beginRequest: ReturnType<typeof vi.fn>;
  endRequest: ReturnType<typeof vi.fn>;
  watcherJoined: ReturnType<typeof vi.fn>;
  watcherLeft: ReturnType<typeof vi.fn>;
} {
  return {
    beginRequest: vi.fn(),
    endRequest: vi.fn(),
    watcherJoined: vi.fn(),
    watcherLeft: vi.fn(),
    isPaused: vi.fn(() => false),
    watcherCount: vi.fn(() => 0),
    flush: vi.fn(async () => undefined),
    dispose: vi.fn()
  };
}

describe("idle controller", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    poolQueryMock.mockReset();
    connectMock.mockReset();
    closePoolMock.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("pauses after exactly five idle minutes and resumes on the next request", async () => {
    const events: string[] = [];
    const idle = createIdleController({
      idleMs: 5 * 60 * 1000,
      onPause: () => {
        events.push("pause");
      },
      onResume: () => {
        events.push("resume");
      }
    });

    await vi.advanceTimersByTimeAsync(5 * 60 * 1000 - 1);
    await idle.flush();
    expect(events).toEqual([]);
    expect(idle.isPaused()).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    await idle.flush();
    expect(events).toEqual(["pause"]);
    expect(idle.isPaused()).toBe(true);

    idle.beginRequest();
    await idle.flush();
    expect(events).toEqual(["pause", "resume"]);
    expect(idle.isPaused()).toBe(false);

    idle.endRequest();
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
    await idle.flush();
    expect(events).toEqual(["pause", "resume", "pause"]);
    idle.dispose();
  });

  it("stays awake while a WebSocket watcher is connected and counts from disconnect", async () => {
    const events: string[] = [];
    const idle = createIdleController({
      idleMs: 5 * 60 * 1000,
      onPause: () => {
        events.push("pause");
      },
      onResume: () => {
        events.push("resume");
      }
    });

    idle.watcherJoined();
    await vi.advanceTimersByTimeAsync(30 * 60 * 1000);
    await idle.flush();
    expect(events).toEqual([]);
    expect(idle.watcherCount()).toBe(1);

    idle.watcherLeft();
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000 - 1);
    await idle.flush();
    expect(events).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    await idle.flush();
    expect(events).toEqual(["pause"]);

    // A new watcher immediately wakes the runtime again.
    idle.watcherJoined();
    await idle.flush();
    expect(events).toEqual(["pause", "resume"]);
    idle.dispose();
  });

  it("does not pause while a request is still active and resets the idle window", async () => {
    const events: string[] = [];
    const idle = createIdleController({
      idleMs: 1000,
      onPause: () => {
        events.push("pause");
      }
    });

    idle.beginRequest();
    await vi.advanceTimersByTimeAsync(5000);
    await idle.flush();
    expect(events).toEqual([]);

    idle.endRequest();
    await vi.advanceTimersByTimeAsync(999);
    await idle.flush();
    expect(events).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    await idle.flush();
    expect(events).toEqual(["pause"]);
    idle.dispose();
  });
});

describe("API activity middleware", () => {
  beforeEach(() => {
    poolQueryMock.mockReset();
    connectMock.mockReset();
    closePoolMock.mockReset();
  });

  it("health does not call the idle controller, while match API calls do", async () => {
    const idle = idleSpy();
    const testApp = createApp(idle);
    poolQueryMock.mockResolvedValueOnce({ rows: [], rowCount: 0 });

    const health = await request(testApp).get("/api/health");
    expect(health.status).toBe(200);
    expect(health.body).toEqual({ status: "ok" });
    expect(idle.beginRequest).not.toHaveBeenCalled();
    expect(idle.endRequest).not.toHaveBeenCalled();
    expect(poolQueryMock).not.toHaveBeenCalled();

    const matches = await request(testApp).get("/api/matches");
    expect(matches.status).toBe(200);
    expect(idle.beginRequest).toHaveBeenCalledTimes(1);
    expect(idle.endRequest).toHaveBeenCalledTimes(1);
    expect(poolQueryMock).toHaveBeenCalledTimes(1);
  });

  it("health does not wake a paused runtime; a match API request resumes immediately", async () => {
    let pauses = 0;
    let resumes = 0;
    const idle = createIdleController({
      idleMs: 30,
      onPause: () => {
        pauses += 1;
      },
      onResume: () => {
        resumes += 1;
      }
    });
    const testApp = createApp(idle);
    poolQueryMock.mockResolvedValue({ rows: [], rowCount: 0 });

    await sleep(60);
    await idle.flush();
    expect(pauses).toBe(1);
    expect(idle.isPaused()).toBe(true);

    const health = await request(testApp).get("/api/health");
    await idle.flush();
    expect(health.status).toBe(200);
    expect(idle.isPaused()).toBe(true);
    expect(resumes).toBe(0);
    expect(poolQueryMock).not.toHaveBeenCalled();

    const matches = await request(testApp).get("/api/matches");
    await idle.flush();
    expect(matches.status).toBe(200);
    expect(idle.isPaused()).toBe(false);
    expect(resumes).toBe(1);
    expect(poolQueryMock).toHaveBeenCalledTimes(1);
    idle.dispose();
  });
});

describe("resumable simulator", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    poolQueryMock.mockReset();
    connectMock.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function makeClient() {
    let seq = 0;
    return {
      release: vi.fn(),
      query: vi.fn(async (sql: string) => {
        if (/^(BEGIN|COMMIT|ROLLBACK)/.test(sql.trim())) {
          return { rows: [], rowCount: 0 };
        }
        if (sql.includes("FROM matches WHERE id = $1 FOR UPDATE")) {
          return { rows: [{ id: "demo", current_loop: 1 }], rowCount: 1 };
        }
        if (sql.includes("SELECT innings FROM balls")) {
          return { rows: [], rowCount: 0 };
        }
        if (sql.includes("COUNT(*)::int AS count")) {
          return { rows: [{ count: 0 }], rowCount: 1 };
        }
        if (sql.includes("COUNT(*) FILTER (WHERE extra IS NULL)")) {
          return { rows: [{ legal: 0, wickets: 0 }], rowCount: 1 };
        }
        if (sql.trim().startsWith("INSERT INTO balls")) {
          seq += 1;
          return {
            rows: [
              {
                seq,
                match_id: "demo",
                loop: 1,
                innings: 1,
                over: 1,
                ball: 1,
                runs: 0,
                extra: null,
                wicket: false,
                batter: "Rohan",
                bowler: "Zaheer",
                created_at: new Date(1_700_000_000_000).toISOString()
              }
            ],
            rowCount: 1
          };
        }
        throw new Error(`Unhandled simulator SQL: ${sql}`);
      })
    };
  }

  it("pauses lease renewal and ball queries, then resumes on demand", async () => {
    const client = makeClient();
    connectMock.mockResolvedValue(client);
    poolQueryMock.mockResolvedValue({ rows: [], rowCount: 1 });

    const simulator = await createSimulator("demo", 1000);
    expect(poolQueryMock.mock.calls[0][0]).toContain("INSERT INTO simulator_locks");

    // First tick renews the lease before bowling.
    await vi.advanceTimersByTimeAsync(0);
    expect(poolQueryMock.mock.calls.some(([sql]) => String(sql).includes("UPDATE simulator_locks"))).toBe(
      true
    );
    expect(connectMock).toHaveBeenCalledTimes(1);

    await simulator.pause();
    expect(simulator.isPaused()).toBe(true);
    expect(simulator.isRunning()).toBe(false);
    expect(poolQueryMock.mock.calls.some(([sql]) => String(sql).includes("DELETE FROM simulator_locks"))).toBe(
      true
    );

    // While paused, no timer, lease renewal or ball query may run.
    poolQueryMock.mockClear();
    connectMock.mockClear();
    client.query.mockClear();
    await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
    expect(poolQueryMock).not.toHaveBeenCalled();
    expect(connectMock).not.toHaveBeenCalled();
    expect(client.query).not.toHaveBeenCalled();

    await simulator.resume();
    expect(simulator.isPaused()).toBe(false);
    expect(poolQueryMock.mock.calls.some(([sql]) => String(sql).includes("INSERT INTO simulator_locks"))).toBe(
      true
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(client.query).toHaveBeenCalled();
    await simulator.stop();
  });

  it("stop clears timers and releases the lease", async () => {
    const client = makeClient();
    connectMock.mockResolvedValue(client);
    poolQueryMock.mockResolvedValue({ rows: [], rowCount: 1 });

    const simulator = await createSimulator("demo", 1000);
    await simulator.stop();
    poolQueryMock.mockClear();
    connectMock.mockClear();
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
    expect(poolQueryMock).not.toHaveBeenCalled();
    expect(connectMock).not.toHaveBeenCalled();
  });
});
