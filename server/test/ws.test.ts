import { afterEach, describe, expect, it, vi } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import WebSocket from "ws";

const { queryMock, ballListeners, leaderboardListeners } = vi.hoisted(() => {
  if (!process.env.JWT_SECRET) {
    process.env.JWT_SECRET = "test-secret";
  }
  return {
    queryMock: vi.fn(),
    ballListeners: new Set<(ball: unknown) => void>(),
    leaderboardListeners: new Set<(matchId: string) => void>()
  };
});

vi.mock("../src/db/pool", () => ({
  query: (...args: unknown[]) => queryMock(...args),
  getPool: vi.fn(),
  closePool: vi.fn()
}));

vi.mock("../src/matches/simulator", () => ({
  onBall: (listener: (ball: unknown) => void) => {
    ballListeners.add(listener);
    return () => {
      ballListeners.delete(listener);
    };
  },
  onLeaderboard: (listener: (matchId: string) => void) => {
    leaderboardListeners.add(listener);
    return () => {
      leaderboardListeners.delete(listener);
    };
  }
}));

import { attachWebSocket, type WsHub } from "../src/ws/hub";
import { notifyChatMessage } from "../src/chat/events";
import { notifyCommentary } from "../src/commentary/events";
import type { Ball } from "../src/matches/ball";
import type { IdleController } from "../src/runtime/idle";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(predicate: () => boolean, timeoutMs = 1500): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) {
      return;
    }
    await sleep(10);
  }
  throw new Error("Timed out waiting for condition");
}

function makeBall(seq: number): Ball {
  return {
    seq,
    matchId: "demo",
    loop: 1,
    innings: 1,
    over: 1,
    ball: seq,
    runs: seq % 6,
    extra: null,
    wicket: false,
    batter: "Rohan",
    bowler: "Zaheer",
    createdAt: new Date(1_700_000_000_000 + seq * 1000).toISOString()
  };
}

function makeRow(seq: number) {
  const ball = makeBall(seq);
  return {
    seq: ball.seq,
    match_id: ball.matchId,
    loop: ball.loop,
    innings: ball.innings,
    over: ball.over,
    ball: ball.ball,
    runs: ball.runs,
    extra: ball.extra,
    wicket: ball.wicket,
    batter: ball.batter,
    bowler: ball.bowler,
    created_at: ball.createdAt
  };
}

function emitBall(seq: number): void {
  const ball = makeBall(seq);
  for (const listener of ballListeners) {
    listener(ball);
  }
}

function emitLeaderboard(matchId: string): void {
  for (const listener of leaderboardListeners) {
    listener(matchId);
  }
}

function connect(url: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.once("open", () => resolve(ws));
    ws.once("error", reject);
  });
}

describe("WebSocket hub", () => {
  let server: Server | null = null;
  let hub: WsHub | null = null;

  async function startServer(idle?: IdleController): Promise<string> {
    server = createServer((_request, response) => {
      response.end("ok");
    });
    hub = attachWebSocket(server, idle ? { idle } : {});
    await new Promise<void>((resolve) => server!.listen(0, resolve));
    const { port } = server.address() as AddressInfo;
    return `ws://127.0.0.1:${port}`;
  }

  afterEach(async () => {
    if (hub) {
      await hub.close();
      hub = null;
    }
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = null;
    }
    queryMock.mockReset();
  });

  it("replays after since, buffers live balls, removes duplicates, then goes live", async () => {
    const base = await startServer();
    let resolveReplay: (value: unknown) => void = () => undefined;
    const replayPromise = new Promise((resolve) => {
      resolveReplay = resolve;
    });
    queryMock.mockReturnValueOnce(replayPromise);

    const ws = await connect(`${base}/ws?matchId=demo&since=5`);
    const messages: Array<{ type: string; seq: number; replayed?: boolean }> = [];
    ws.on("message", (data) => messages.push(JSON.parse(data.toString())));

    await waitFor(() => queryMock.mock.calls.length === 1);
    expect(queryMock.mock.calls[0][1]).toEqual(["demo", 5]);

    // Live balls arriving during DB replay are buffered; 8 duplicates a DB row.
    emitBall(8);
    emitBall(9);

    resolveReplay({ rows: [makeRow(6), makeRow(7), makeRow(8)], rowCount: 3 });

    await waitFor(() => messages.length >= 4);
    emitBall(10);
    await waitFor(() => messages.length >= 5);

    expect(messages.map((message) => message.type)).toEqual(["ball", "ball", "ball", "ball", "ball"]);
    expect(messages.map((message) => message.seq)).toEqual([6, 7, 8, 9, 10]);
    // DB replay rows are flagged so the UI does not celebrate old balls.
    expect(messages.map((message) => message.replayed === true)).toEqual([
      true,
      true,
      true,
      false,
      false
    ]);
    ws.close();
  });

  it("notifies the idle controller when watchers join and leave", async () => {
    const watcherJoined = vi.fn();
    const watcherLeft = vi.fn();
    const idle = {
      beginRequest: vi.fn(),
      endRequest: vi.fn(),
      watcherJoined,
      watcherLeft,
      isPaused: vi.fn(() => false),
      watcherCount: vi.fn(() => 0),
      flush: vi.fn(async () => undefined),
      dispose: vi.fn()
    } satisfies IdleController;
    const base = await startServer(idle);

    const ws = await connect(`${base}/ws?matchId=demo`);
    expect(watcherJoined).toHaveBeenCalledTimes(1);

    ws.close();
    await waitFor(() => watcherLeft.mock.calls.length === 1);
    expect(watcherLeft).toHaveBeenCalledTimes(1);
  });

  it("tracks how many WebSocket clients are watching each match", async () => {
    const base = await startServer();
    expect(hub?.watcherCount("demo")).toBe(0);

    const ws = await connect(`${base}/ws?matchId=demo`);
    expect(hub?.watcherCount("demo")).toBe(1);
    expect(hub?.watcherCount("other")).toBe(0);

    ws.close();
    await waitFor(() => hub?.watcherCount("demo") === 0);
  });

  it("without since sends only live balls", async () => {
    const base = await startServer();
    const ws = await connect(`${base}/ws?matchId=demo`);
    const messages: Array<{ seq: number }> = [];
    ws.on("message", (data) => messages.push(JSON.parse(data.toString())));

    await sleep(50);
    emitBall(21);
    await waitFor(() => messages.length === 1);

    expect(messages.map((message) => message.seq)).toEqual([21]);
    expect(queryMock).not.toHaveBeenCalled();
    ws.close();
  });

  it("does not query Postgres for leaderboard updates when nobody is watching", async () => {
    await startServer();
    emitLeaderboard("demo");
    await sleep(20);
    expect(queryMock).not.toHaveBeenCalled();
  });

  it("broadcasts leaderboard updates to connected clients", async () => {
    const base = await startServer();
    const ws = await connect(`${base}/ws?matchId=demo`);
    const messages: Array<{ type: string; [key: string]: unknown }> = [];
    ws.on("message", (data) => messages.push(JSON.parse(data.toString())));

    await sleep(30);
    queryMock.mockResolvedValueOnce({
      rows: [{ user_id: 2, name: "Asha", score: 13, predictions: 2, scored: 2 }],
      rowCount: 1
    });
    emitLeaderboard("demo");
    await waitFor(() => messages.length === 1);

    expect(messages[0]).toEqual({
      type: "leaderboard",
      matchId: "demo",
      leaderboard: [{ rank: 1, userId: 2, name: "Asha", score: 13, predictions: 2, scored: 2 }]
    });
    expect(queryMock.mock.calls[0][1]).toEqual(["demo"]);
    ws.close();
  });

  it("broadcasts commentary updates without changing ball messages", async () => {
    const base = await startServer();
    const ws = await connect(`${base}/ws?matchId=demo`);
    const messages: Array<{ type: string; [key: string]: unknown }> = [];
    ws.on("message", (data) => messages.push(JSON.parse(data.toString())));

    await sleep(30);
    const entry = {
      id: 9,
      matchId: "demo",
      loop: 1,
      innings: 1,
      over: 1,
      ball: 6,
      text: "Over 1: 12 runs.",
      createdAt: "2026-12-27T10:00:00.000Z"
    };
    notifyCommentary(entry);
    await waitFor(() => messages.length === 1);

    expect(messages[0]).toEqual({ type: "commentary", matchId: "demo", commentary: entry });

    emitBall(40);
    await waitFor(() => messages.length === 2);
    expect(messages[1]).toMatchObject({ type: "ball", seq: 40 });
    ws.close();
  });

  it("broadcasts chat messages without changing ball messages", async () => {
    const base = await startServer();
    const ws = await connect(`${base}/ws?matchId=demo`);
    const messages: Array<{ type: string; [key: string]: unknown }> = [];
    ws.on("message", (data) => messages.push(JSON.parse(data.toString())));

    await sleep(30);
    const chat = {
      id: 5,
      matchId: "demo",
      userId: 2,
      name: "Asha",
      text: "Go India!",
      createdAt: "2026-12-27T10:00:00.000Z"
    };
    notifyChatMessage(chat);
    await waitFor(() => messages.length === 1);

    expect(messages[0]).toEqual({ type: "chat", message: chat });

    emitBall(30);
    await waitFor(() => messages.length === 2);
    expect(messages[1]).toMatchObject({ type: "ball", seq: 30 });
    ws.close();
  });

  it("closes sockets with missing or invalid query parameters", async () => {
    const base = await startServer();
    const missingMatch = new WebSocket(`${base}/ws`);
    const codeMissing = await new Promise<number>((resolve) => {
      missingMatch.once("close", (code) => resolve(code));
    });
    expect(codeMissing).toBe(1008);

    const badSince = new WebSocket(`${base}/ws?matchId=demo&since=abc`);
    const codeBadSince = await new Promise<number>((resolve) => {
      badSince.once("close", (code) => resolve(code));
    });
    expect(codeBadSince).toBe(1008);
  });
});
