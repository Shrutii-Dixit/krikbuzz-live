import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";

const { queryMock, callGroqMock } = vi.hoisted(() => {
  if (!process.env.JWT_SECRET) {
    process.env.JWT_SECRET = "test-secret";
  }
  return { queryMock: vi.fn(), callGroqMock: vi.fn() };
});

vi.mock("../src/db/pool", () => ({
  query: (...args: unknown[]) => queryMock(...args),
  getPool: vi.fn(),
  closePool: vi.fn()
}));

vi.mock("../src/ai/groq", () => ({
  callGroq: (...args: unknown[]) => callGroqMock(...args),
  defaultGroqConfig: () => ({ apiKey: undefined, models: [] }),
  timeoutMs: 100
}));

import { app } from "../src/app";
import { onCommentary } from "../src/commentary/events";
import type { CommentaryEntry } from "../src/commentary/entry";
import {
  COMMENTARY_LLM_MIN_INTERVAL_MS,
  generateOverCommentary,
  resetCommentaryLlmThrottle
} from "../src/commentary/service";
import { buildTemplateCommentary, computeOverStats } from "../src/commentary/stats";
import type { OverEndInfo } from "../src/matches/simulator";

interface FakeBallRow {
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

interface FakeCacheRow {
  id: number;
  match_id: string;
  loop: number;
  innings: number;
  over_number: number;
  ball_number: number;
  text: string;
  created_at: Date;
}

const dbState = {
  matches: new Set(["demo"]),
  balls: [] as FakeBallRow[],
  cache: [] as FakeCacheRow[],
  nextId: 1
};

function ballRow(
  spec: Partial<FakeBallRow> & { seq: number; over: number; ball: number }
): FakeBallRow {
  return {
    match_id: "demo",
    loop: 1,
    innings: 1,
    runs: 0,
    extra: null,
    wicket: false,
    batter: "Rohan",
    bowler: "Zaheer",
    created_at: new Date(1_700_000_000_000 + spec.seq * 1000).toISOString(),
    ...spec
  };
}

function seedOver(spec: { loop?: number; innings?: number; over?: number; startSeq?: number } = {}) {
  const loop = spec.loop ?? 1;
  const innings = spec.innings ?? 1;
  const over = spec.over ?? 1;
  const startSeq = spec.startSeq ?? 1;
  const balls: Array<Partial<FakeBallRow>> = [
    { runs: 4 },
    { runs: 1 },
    { runs: 0, wicket: true },
    { runs: 6 },
    { runs: 1 },
    { runs: 0 }
  ];
  balls.forEach((partial, index) => {
    dbState.balls.push(
      ballRow({
        seq: startSeq + index,
        loop,
        innings,
        over,
        ball: index + 1,
        ...partial
      })
    );
  });
}

function setupDb(): void {
  queryMock.mockImplementation(async (sql: string, params: unknown[] = []) => {
    if (sql.includes("FROM matches WHERE id = $1")) {
      return dbState.matches.has(String(params[0]))
        ? { rows: [{ id: String(params[0]) }], rowCount: 1 }
        : { rows: [], rowCount: 0 };
    }

    if (sql.includes("FROM commentary_cache") && sql.includes("over_number = $4")) {
      const rows = dbState.cache
        .filter(
          (row) =>
            row.match_id === params[0] &&
            row.loop === Number(params[1]) &&
            row.innings === Number(params[2]) &&
            row.over_number === Number(params[3])
        )
        .sort((a, b) => b.id - a.id);
      return { rows: rows.slice(0, 1), rowCount: rows.length > 0 ? 1 : 0 };
    }

    if (sql.includes("FROM commentary_cache") && sql.includes("ORDER BY id DESC")) {
      const rows = dbState.cache
        .filter((row) => row.match_id === params[0])
        .sort((a, b) => b.id - a.id)
        .slice(0, Number(params[1]));
      return { rows, rowCount: rows.length };
    }

    if (sql.includes("FROM balls")) {
      const rows = dbState.balls
        .filter(
          (row) =>
            row.match_id === params[0] &&
            row.loop === Number(params[1]) &&
            row.innings === Number(params[2]) &&
            row.over <= Number(params[3])
        )
        .sort((a, b) => a.seq - b.seq);
      return { rows, rowCount: rows.length };
    }

    if (sql.trim().startsWith("INSERT INTO commentary_cache")) {
      const [matchId, loop, innings, over, ball, text] = params as [
        string,
        number,
        number,
        number,
        number,
        string
      ];
      let row = dbState.cache.find(
        (item) =>
          item.match_id === matchId &&
          item.loop === Number(loop) &&
          item.innings === Number(innings) &&
          item.over_number === Number(over) &&
          item.ball_number === Number(ball)
      );
      if (row) {
        row.text = text;
      } else {
        row = {
          id: dbState.nextId++,
          match_id: matchId,
          loop: Number(loop),
          innings: Number(innings),
          over_number: Number(over),
          ball_number: Number(ball),
          text,
          created_at: new Date("2026-12-27T10:00:00.000Z")
        };
        dbState.cache.push(row);
      }
      return { rows: [row], rowCount: 1 };
    }

    throw new Error(`Unhandled SQL in commentary test fake: ${sql}`);
  });
}

const info: OverEndInfo = {
  matchId: "demo",
  loop: 1,
  innings: 1,
  over: 1,
  ball: 6
};

const TEMPLATE =
  "Over 1: 12 runs, 1 wicket, 1 four, 1 six. 1st innings: 12/1 after 1.0 overs.";

describe("commentary stats and template", () => {
  it("computes over runs, wickets, fours, sixes and score from stored balls", () => {
    const balls = [
      { over: 1, runs: 4 },
      { over: 1, runs: 1 },
      { over: 1, runs: 0, wicket: true },
      { over: 1, runs: 6 },
      { over: 1, runs: 1 },
      { over: 1, runs: 0 }
    ];
    const stats = computeOverStats("demo", 1, 1, 1, balls);
    expect(stats).toMatchObject({
      over: 1,
      overRuns: 12,
      overWickets: 1,
      fours: 1,
      sixes: 1,
      score: { runs: 12, wickets: 1, legalBalls: 6, overs: "1.0", runRate: 12 }
    });
    expect(buildTemplateCommentary(stats!)).toBe(TEMPLATE);
  });

  it("uses correct singular and plural wording, including sixes", () => {
    const twoSixes = [
      { over: 1, runs: 4 },
      { over: 1, runs: 4 },
      { over: 1, runs: 6 },
      { over: 1, runs: 6 },
      { over: 1, runs: 0 },
      { over: 1, runs: 0 }
    ];
    expect(buildTemplateCommentary(computeOverStats("demo", 1, 1, 1, twoSixes)!)).toBe(
      "Over 1: 20 runs, 0 wickets, 2 fours, 2 sixes. 1st innings: 20/0 after 1.0 overs."
    );

    const noSixes = [
      { over: 1, runs: 4 },
      { over: 1, runs: 0 },
      { over: 1, runs: 0 },
      { over: 1, runs: 0 },
      { over: 1, runs: 0 },
      { over: 1, runs: 0 }
    ];
    expect(buildTemplateCommentary(computeOverStats("demo", 1, 1, 1, noSixes)!)).toBe(
      "Over 1: 4 runs, 0 wickets, 1 four, 0 sixes. 1st innings: 4/0 after 1.0 overs."
    );
  });
});

describe("generateOverCommentary", () => {
  beforeEach(() => {
    queryMock.mockReset();
    callGroqMock.mockReset();
    resetCommentaryLlmThrottle();
    dbState.balls = [];
    dbState.cache = [];
    dbState.nextId = 1;
    setupDb();
  });

  function broadcastCollector(): { entries: CommentaryEntry[]; unsubscribe: () => void } {
    const entries: CommentaryEntry[] = [];
    const unsubscribe = onCommentary((entry) => entries.push(entry));
    return { entries, unsubscribe };
  }

  it("stores and broadcasts the template at once, then updates with grounded AI text", async () => {
    seedOver();
    const { entries, unsubscribe } = broadcastCollector();
    const seenStats: unknown[] = [];
    const log = vi.spyOn(console, "log").mockImplementation(() => {});

    try {
      const result = await generateOverCommentary(info, {
        hasWatchers: () => true,
        callLlm: async (stats) => {
          seenStats.push(stats);
          return "A solid over with 12 runs and 1 wicket, including a four and a six.";
        }
      });

      expect(entries).toHaveLength(2);
      expect(entries[0].text).toBe(TEMPLATE);
      expect(entries[1].text).toBe(
        "A solid over with 12 runs and 1 wicket, including a four and a six."
      );
      expect(entries[0].id).toBe(entries[1].id);
      expect(result?.text).toBe(entries[1].text);
      expect(seenStats).toHaveLength(1);
      expect(seenStats[0]).toMatchObject({
        overRuns: 12,
        overWickets: 1,
        fours: 1,
        sixes: 1,
        score: { runs: 12, wickets: 1, overs: "1.0", runRate: 12 }
      });
      expect(dbState.cache).toHaveLength(1);
      expect(dbState.cache[0]).toMatchObject({
        match_id: "demo",
        loop: 1,
        innings: 1,
        over_number: 1,
        ball_number: 6,
        text: entries[1].text
      });
      expect(callGroqMock).not.toHaveBeenCalled();
      const logs = log.mock.calls.flat().join("\n");
      expect(logs).toContain("source=template");
      expect(logs).toContain("source=llm");
    } finally {
      log.mockRestore();
      unsubscribe();
    }
  });

  it("calls the LLM once per over and uses the cache on repeat", async () => {
    seedOver();
    let llmCalls = 0;
    const callLlm = async (): Promise<string> => {
      llmCalls += 1;
      return "12 runs and 1 wicket from the over.";
    };

    const first = await generateOverCommentary(info, { callLlm, hasWatchers: () => true });
    expect(llmCalls).toBe(1);
    expect(dbState.cache).toHaveLength(1);

    const { entries, unsubscribe } = broadcastCollector();
    try {
      const second = await generateOverCommentary(info, { callLlm, hasWatchers: () => true });
      expect(llmCalls).toBe(1);
      expect(second).toEqual(first);
      expect(entries).toHaveLength(0);
      expect(dbState.cache).toHaveLength(1);
    } finally {
      unsubscribe();
    }
  });

  it("keys the cache by loop so a new loop generates its own commentary", async () => {
    seedOver({ loop: 1 });
    seedOver({ loop: 2, startSeq: 100 });
    let llmCalls = 0;
    let now = 1_000_000;
    const callLlm = async (): Promise<string> => {
      llmCalls += 1;
      return "12 runs and 1 wicket from the over.";
    };
    const options = {
      callLlm,
      hasWatchers: () => true,
      now: () => now
    };

    await generateOverCommentary(info, options);
    now += COMMENTARY_LLM_MIN_INTERVAL_MS;
    await generateOverCommentary({ ...info, loop: 2 }, options);

    expect(llmCalls).toBe(2);
    expect(dbState.cache).toHaveLength(2);
    expect(dbState.cache.map((row) => row.loop)).toEqual([1, 2]);
  });

  it("skips the LLM when no WebSocket client is watching the match", async () => {
    seedOver();
    let llmCalls = 0;
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const result = await generateOverCommentary(info, {
        hasWatchers: () => false,
        callLlm: async () => {
          llmCalls += 1;
          return "Should not be called";
        }
      });
      expect(llmCalls).toBe(0);
      expect(result?.text).toBe(TEMPLATE);
      expect(dbState.cache).toHaveLength(1);
      expect(dbState.cache[0].text).toBe(TEMPLATE);
      expect(log.mock.calls.flat().join("\n")).toContain("source=template");
      expect(warn.mock.calls.flat().join("\n")).toContain("no WebSocket watcher");
    } finally {
      log.mockRestore();
      warn.mockRestore();
    }
  });

  it("calls the LLM at most once every 2 minutes and keeps the template for other overs", async () => {
    seedOver({ over: 1 });
    seedOver({ over: 2, startSeq: 20 });
    seedOver({ over: 3, startSeq: 40 });
    let now = 1_000_000;
    let llmCalls = 0;
    const callLlm = async (): Promise<string> => {
      llmCalls += 1;
      return "12 runs and 1 wicket from the over.";
    };
    const options = { callLlm, hasWatchers: () => true, now: () => now };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    try {
      await generateOverCommentary({ ...info, over: 1 }, options);
      expect(llmCalls).toBe(1);

      now += 60_000;
      const second = await generateOverCommentary({ ...info, over: 2 }, options);
      expect(llmCalls).toBe(1);
      expect(second?.text).toContain("Over 2:");
      expect(dbState.cache.find((row) => row.over_number === 2)?.text).toBe(second?.text);
      expect(warn.mock.calls.flat().join("\n")).toContain("2-minute limit");

      now += COMMENTARY_LLM_MIN_INTERVAL_MS;
      await generateOverCommentary({ ...info, over: 3 }, options);
      expect(llmCalls).toBe(2);
    } finally {
      warn.mockRestore();
    }
  });

  it("falls back to the template when the LLM fails", async () => {
    seedOver();
    const { entries, unsubscribe } = broadcastCollector();
    try {
      const result = await generateOverCommentary(info, {
        callLlm: async () => null,
        hasWatchers: () => true
      });
      expect(result?.text).toBe(TEMPLATE);
      expect(entries).toHaveLength(1);
      expect(entries[0].text).toBe(TEMPLATE);
      expect(dbState.cache[0].text).toBe(TEMPLATE);
    } finally {
      unsubscribe();
    }
  });

  it("rejects AI lines with numbers not present in the ball data and logs why", async () => {
    seedOver();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { entries, unsubscribe } = broadcastCollector();
    try {
      const result = await generateOverCommentary(info, {
        callLlm: async () => "Over 1 had 99 runs and 1 wicket.",
        hasWatchers: () => true
      });
      expect(result?.text).toBe(TEMPLATE);
      expect(entries).toHaveLength(1);
      expect(entries[0].text).toBe(TEMPLATE);
      expect(dbState.cache[0].text).toBe(TEMPLATE);
      const logs = warn.mock.calls.flat().join("\n");
      expect(logs).toContain("Commentary AI rejected");
      expect(logs).toContain("numbers not in ball data");
      expect(logs).toContain("99");
    } finally {
      unsubscribe();
      warn.mockRestore();
    }
  });

  it("logs the LLM error reason without secrets and keeps the template", async () => {
    seedOver();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { entries, unsubscribe } = broadcastCollector();
    try {
      const result = await generateOverCommentary(info, {
        callLlm: async () => {
          throw new Error("request timed out");
        },
        hasWatchers: () => true
      });
      expect(result?.text).toBe(TEMPLATE);
      expect(entries).toHaveLength(1);
      const logs = warn.mock.calls.flat().join("\n");
      expect(logs).toContain("Commentary AI failed");
      expect(logs).toContain("request timed out");
    } finally {
      unsubscribe();
      warn.mockRestore();
    }
  });

  it("returns null when there are no stored balls for the over", async () => {
    const calls: unknown[] = [];
    const result = await generateOverCommentary(info, {
      callLlm: async (stats) => {
        calls.push(stats);
        return "Should not be called";
      }
    });
    expect(result).toBeNull();
    expect(calls).toHaveLength(0);
    expect(dbState.cache).toHaveLength(0);
  });
});

describe("GET /api/matches/:id/commentary", () => {
  beforeEach(() => {
    queryMock.mockReset();
    dbState.cache = [];
    dbState.nextId = 1;
    setupDb();
  });

  it("returns recent commentary publicly in oldest-to-newest order", async () => {
    dbState.cache = [
      {
        id: 2,
        match_id: "demo",
        loop: 1,
        innings: 1,
        over_number: 2,
        ball_number: 6,
        text: "Second over summary.",
        created_at: new Date("2026-12-27T10:00:02.000Z")
      },
      {
        id: 1,
        match_id: "demo",
        loop: 1,
        innings: 1,
        over_number: 1,
        ball_number: 6,
        text: "First over summary.",
        created_at: new Date("2026-12-27T10:00:01.000Z")
      }
    ];

    const response = await request(app).get("/api/matches/demo/commentary");

    expect(response.status).toBe(200);
    expect(response.body.commentary.map((entry: CommentaryEntry) => entry.over)).toEqual([1, 2]);
    expect(response.body.commentary[0]).toEqual({
      id: 1,
      matchId: "demo",
      loop: 1,
      innings: 1,
      over: 1,
      ball: 6,
      text: "First over summary.",
      createdAt: "2026-12-27T10:00:01.000Z"
    });

    const missing = await request(app).get("/api/matches/missing/commentary");
    expect(missing.status).toBe(404);
  });
});
