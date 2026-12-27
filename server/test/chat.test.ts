import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";

const { queryMock, moderateMock } = vi.hoisted(() => {
  if (!process.env.JWT_SECRET) {
    process.env.JWT_SECRET = "test-secret";
  }
  return { queryMock: vi.fn(), moderateMock: vi.fn() };
});

vi.mock("../src/db/pool", () => ({
  query: (...args: unknown[]) => queryMock(...args),
  getPool: vi.fn(),
  closePool: vi.fn()
}));

vi.mock("../src/chat/moderation", () => ({
  moderateText: (...args: unknown[]) => moderateMock(...args)
}));

import { app } from "../src/app";
import { signToken } from "../src/auth/tokens";
import { onChatMessage, type ChatMessage } from "../src/chat/events";
import { checkRateLimit, resetRateLimits } from "../src/chat/rateLimit";

const fanToken = signToken({
  id: 2,
  email: "fan@example.com",
  name: "Fan",
  role: "fan"
});

const secondFanToken = signToken({
  id: 3,
  email: "fan2@example.com",
  name: "Fan Two",
  role: "fan"
});

const adminToken = signToken({
  id: 1,
  email: "admin@example.com",
  name: "Admin",
  role: "admin"
});

interface ChatRow {
  id: number;
  user_id: number;
  match_id: string;
  text: string;
  created_at: Date;
  name?: string;
}

const NAMES: Record<number, string> = { 1: "Admin", 2: "Fan", 3: "Fan Two" };

const dbState = {
  nextId: 1,
  messages: [] as ChatRow[],
  recentRows: null as ChatRow[] | null,
  events: [] as string[]
};

function setupDb(): void {
  queryMock.mockImplementation(async (sql: string, params: unknown[] = []) => {
    if (sql.includes("FROM matches WHERE id = $1")) {
      return params[0] === "demo"
        ? { rows: [{ id: "demo" }], rowCount: 1 }
        : { rows: [], rowCount: 0 };
    }

    if (sql.trim().startsWith("INSERT INTO chat_messages")) {
      const row: ChatRow = {
        id: dbState.nextId++,
        user_id: Number(params[0]),
        match_id: String(params[1]),
        text: String(params[2]),
        created_at: new Date("2026-12-27T10:00:00.000Z")
      };
      dbState.messages.push(row);
      dbState.events.push("insert");
      return { rows: [row], rowCount: 1 };
    }

    if (sql.includes("FROM chat_messages m")) {
      const rows = dbState.recentRows ?? dbState.messages;
      const filtered = rows
        .filter((row) => row.match_id === params[0])
        .sort((a, b) => b.id - a.id)
        .slice(0, Number(params[1] ?? 50));
      return { rows: filtered, rowCount: filtered.length };
    }

    throw new Error(`Unhandled SQL in chat test fake: ${sql}`);
  });
}

describe("chat API", () => {
  beforeEach(() => {
    queryMock.mockReset();
    moderateMock.mockReset();
    moderateMock.mockResolvedValue({ blocked: false });
    resetRateLimits();
    dbState.nextId = 1;
    dbState.messages = [];
    dbState.recentRows = null;
    dbState.events = [];
    setupDb();
  });

  it("requires a logged-in user to send a message", async () => {
    const noToken = await request(app)
      .post("/api/matches/demo/chat")
      .send({ text: "Hello" });
    expect(noToken.status).toBe(401);
    expect(queryMock).not.toHaveBeenCalled();
    expect(moderateMock).not.toHaveBeenCalled();

    const badToken = await request(app)
      .post("/api/matches/demo/chat")
      .set("Authorization", "Bearer not-a-token")
      .send({ text: "Hello" });
    expect(badToken.status).toBe(401);
    expect(queryMock).not.toHaveBeenCalled();
  });

  it("validates empty, whitespace-only and too-long messages", async () => {
    for (const text of ["", "   ", "x".repeat(201)]) {
      const response = await request(app)
        .post("/api/matches/demo/chat")
        .set("Authorization", `Bearer ${fanToken}`)
        .send({ text });
      expect(response.status).toBe(400);
    }

    const missing = await request(app)
      .post("/api/matches/demo/chat")
      .set("Authorization", `Bearer ${fanToken}`)
      .send({});
    expect(missing.status).toBe(400);
    expect(queryMock).not.toHaveBeenCalled();
    expect(moderateMock).not.toHaveBeenCalled();
  });

  it("stores and broadcasts an accepted message after moderation", async () => {
    const broadcasts: ChatMessage[] = [];
    const unsubscribe = onChatMessage((message) => {
      broadcasts.push(message);
      dbState.events.push("broadcast");
    });

    try {
      const response = await request(app)
        .post("/api/matches/demo/chat")
        .set("Authorization", `Bearer ${fanToken}`)
        .send({ text: "  Great shot!  " });

      expect(response.status).toBe(200);
      expect(moderateMock).toHaveBeenCalledWith("Great shot!");
      expect(response.body.message).toEqual({
        id: 1,
        matchId: "demo",
        userId: 2,
        name: "Fan",
        text: "Great shot!",
        createdAt: "2026-12-27T10:00:00.000Z"
      });

      const insertCall = queryMock.mock.calls.find(([sql]) =>
        String(sql).trim().startsWith("INSERT INTO chat_messages")
      );
      expect(insertCall?.[1]).toEqual([2, "demo", "Great shot!"]);
      expect(dbState.messages).toHaveLength(1);
      expect(broadcasts).toEqual([response.body.message]);
      expect(dbState.events).toEqual(["insert", "broadcast"]);
    } finally {
      unsubscribe();
    }
  });

  it("allows an admin token to chat too", async () => {
    const response = await request(app)
      .post("/api/matches/demo/chat")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ text: "Welcome everyone" });

    expect(response.status).toBe(200);
    expect(response.body.message.userId).toBe(1);
    expect(response.body.message.name).toBe("Admin");
  });

  it("returns 422 for blocked messages and never stores or broadcasts them", async () => {
    moderateMock.mockResolvedValueOnce({ blocked: true, source: "blocklist" });
    const broadcasts: ChatMessage[] = [];
    const unsubscribe = onChatMessage((message) => broadcasts.push(message));

    try {
      const response = await request(app)
        .post("/api/matches/demo/chat")
        .set("Authorization", `Bearer ${fanToken}`)
        .send({ text: "  you are an idiot  " });

      expect(response.status).toBe(422);
      expect(response.body.error).toMatch(/blocked/i);
      expect(moderateMock).toHaveBeenCalledWith("you are an idiot");
      expect(
        queryMock.mock.calls.some(([sql]) => String(sql).trim().startsWith("INSERT INTO chat_messages"))
      ).toBe(false);
      expect(dbState.messages).toHaveLength(0);
      expect(broadcasts).toHaveLength(0);
    } finally {
      unsubscribe();
    }
  });

  it("returns 404 when the match does not exist", async () => {
    const response = await request(app)
      .post("/api/matches/missing/chat")
      .set("Authorization", `Bearer ${fanToken}`)
      .send({ text: "Hello" });

    expect(response.status).toBe(404);
    expect(moderateMock).not.toHaveBeenCalled();
    expect(dbState.messages).toHaveLength(0);
  });

  it("rate limits a user to 5 messages per 10 seconds (429)", async () => {
    const broadcasts: ChatMessage[] = [];
    const unsubscribe = onChatMessage((message) => broadcasts.push(message));

    try {
      for (let index = 1; index <= 5; index += 1) {
        const response = await request(app)
          .post("/api/matches/demo/chat")
          .set("Authorization", `Bearer ${fanToken}`)
          .send({ text: `Message ${index}` });
        expect(response.status).toBe(200);
      }

      const blocked = await request(app)
        .post("/api/matches/demo/chat")
        .set("Authorization", `Bearer ${fanToken}`)
        .send({ text: "Message 6" });

      expect(blocked.status).toBe(429);
      expect(blocked.body.error).toMatch(/too many messages/i);
      expect(blocked.headers["retry-after"]).toBe("10");
      expect(moderateMock).toHaveBeenCalledTimes(5);
      expect(dbState.messages).toHaveLength(5);
      expect(broadcasts).toHaveLength(5);

      // The limit is per user, not global.
      const otherUser = await request(app)
        .post("/api/matches/demo/chat")
        .set("Authorization", `Bearer ${secondFanToken}`)
        .send({ text: "Hello from the other fan" });
      expect(otherUser.status).toBe(200);
      expect(dbState.messages).toHaveLength(6);
    } finally {
      unsubscribe();
    }
  });

  it("loads the recent 50 messages publicly in oldest-to-newest order", async () => {
    dbState.recentRows = [
      {
        id: 2,
        user_id: 2,
        match_id: "demo",
        text: "Second",
        created_at: new Date("2026-12-27T10:00:02.000Z"),
        name: "Fan"
      },
      {
        id: 1,
        user_id: 1,
        match_id: "demo",
        text: "First",
        created_at: new Date("2026-12-27T10:00:01.000Z"),
        name: "Admin"
      }
    ];

    const response = await request(app).get("/api/matches/demo/chat");

    expect(response.status).toBe(200);
    expect(response.body.messages).toEqual([
      {
        id: 1,
        matchId: "demo",
        userId: 1,
        name: "Admin",
        text: "First",
        createdAt: "2026-12-27T10:00:01.000Z"
      },
      {
        id: 2,
        matchId: "demo",
        userId: 2,
        name: "Fan",
        text: "Second",
        createdAt: "2026-12-27T10:00:02.000Z"
      }
    ]);

    const recentCall = queryMock.mock.calls.find(([sql]) =>
      String(sql).includes("FROM chat_messages m")
    );
    expect(recentCall?.[1]).toEqual(["demo", 50]);

    const missing = await request(app).get("/api/matches/missing/chat");
    expect(missing.status).toBe(404);
  });
});

describe("chat rate limit window", () => {
  beforeEach(() => {
    resetRateLimits();
  });

  it("allows 5 messages in 10 seconds, then blocks until the window passes", () => {
    const start = 1_000_000;
    expect(checkRateLimit(7, start)).toBe(true);
    expect(checkRateLimit(7, start + 1000)).toBe(true);
    expect(checkRateLimit(7, start + 2000)).toBe(true);
    expect(checkRateLimit(7, start + 3000)).toBe(true);
    expect(checkRateLimit(7, start + 4000)).toBe(true);
    expect(checkRateLimit(7, start + 5000)).toBe(false);
    expect(checkRateLimit(7, start + 9999)).toBe(false);
    expect(checkRateLimit(7, start + 10_001)).toBe(true);

    expect(checkRateLimit(8, start + 5000)).toBe(true);
  });
});
