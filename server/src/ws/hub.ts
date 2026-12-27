import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocket, WebSocketServer } from "ws";
import { z } from "zod";
import { query } from "../db/pool";
import { BALL_COLUMNS, toBall, type Ball, type BallRow } from "../matches/ball";
import { getLeaderboard } from "../matches/predictions";
import { onBall, onLeaderboard } from "../matches/simulator";
import { onChatMessage } from "../chat/events";
import { onCommentary } from "../commentary/events";
import type { IdleController } from "../runtime/idle";

const HEARTBEAT_MS = 30_000;
// A socket with more than this much unsent data is treated as slow and dropped.
const MAX_BUFFERED_BYTES = 1_000_000;

const querySchema = z.object({
  matchId: z.string().trim().min(1).max(80),
  since: z.string().regex(/^\d+$/).optional()
});

interface ClientConnection {
  ws: WebSocket;
  matchId: string;
  mode: "buffering" | "live";
  lastSeq: number;
  buffer: Ball[];
  isAlive: boolean;
}

function parseQuery(request: IncomingMessage): { matchId: string; since?: number } | null {
  const url = new URL(request.url ?? "/", "http://localhost");
  if (url.pathname !== "/ws") {
    return null;
  }

  const sinceParam = url.searchParams.get("since");
  const parsed = querySchema.safeParse({
    matchId: url.searchParams.get("matchId") ?? undefined,
    since: sinceParam === null ? undefined : sinceParam
  });
  if (!parsed.success) {
    return null;
  }

  let since: number | undefined;
  if (parsed.data.since !== undefined) {
    since = Number(parsed.data.since);
    if (!Number.isSafeInteger(since)) {
      return null;
    }
  }

  return { matchId: parsed.data.matchId, since };
}

function ballMessage(ball: Ball, replayed = false): string {
  // The UI celebrates only live balls, so replayed balls carry an explicit hint.
  return JSON.stringify(replayed ? { type: "ball", ...ball, replayed: true } : { type: "ball", ...ball });
}

export interface WsHub {
  wss: WebSocketServer;
  watcherCount: (matchId: string) => number;
  close: () => Promise<void>;
}

export interface WsHubOptions {
  idle?: IdleController;
}

export function attachWebSocket(server: Server, options: WsHubOptions = {}): WsHub {
  const wss = new WebSocketServer({ noServer: true });
  const byMatch = new Map<string, Set<ClientConnection>>();
  const allClients = new Set<ClientConnection>();
  let closing = false;

  function removeClient(client: ClientConnection): void {
    if (!allClients.delete(client)) {
      return;
    }
    const group = byMatch.get(client.matchId);
    if (group) {
      group.delete(client);
      if (group.size === 0) {
        byMatch.delete(client.matchId);
      }
    }
    options.idle?.watcherLeft();
  }

  function dropClient(client: ClientConnection): void {
    client.ws.terminate();
    removeClient(client);
  }

  function sendBall(client: ClientConnection, ball: Ball, payload?: string): void {
    if (client.ws.readyState !== WebSocket.OPEN) {
      removeClient(client);
      return;
    }
    if (client.ws.bufferedAmount > MAX_BUFFERED_BYTES) {
      dropClient(client);
      return;
    }

    try {
      client.ws.send(payload ?? ballMessage(ball), (error) => {
        if (error) {
          dropClient(client);
        }
      });
    } catch {
      dropClient(client);
      return;
    }

    client.lastSeq = ball.seq;
  }

  function broadcastBall(ball: Ball): void {
    const group = byMatch.get(ball.matchId);
    if (!group || group.size === 0) {
      return;
    }

    const payload = ballMessage(ball);
    for (const client of [...group]) {
      if (client.ws.readyState !== WebSocket.OPEN) {
        removeClient(client);
        continue;
      }

      if (client.mode === "buffering") {
        client.buffer.push(ball);
        continue;
      }

      if (ball.seq <= client.lastSeq) {
        continue;
      }
      sendBall(client, ball, payload);
    }
  }

  function broadcastMessage(matchId: string, payload: string): void {
    const group = byMatch.get(matchId);
    if (!group || group.size === 0) {
      return;
    }

    for (const client of [...group]) {
      if (client.ws.readyState !== WebSocket.OPEN) {
        removeClient(client);
        continue;
      }
      if (client.ws.bufferedAmount > MAX_BUFFERED_BYTES) {
        dropClient(client);
        continue;
      }
      try {
        client.ws.send(payload, (error) => {
          if (error) {
            dropClient(client);
          }
        });
      } catch {
        dropClient(client);
      }
    }
  }

  const unsubscribe = onBall(broadcastBall);
  const unsubscribeChat = onChatMessage((message) => {
    if (!closing) {
      broadcastMessage(message.matchId, JSON.stringify({ type: "chat", message }));
    }
  });
  const unsubscribeCommentary = onCommentary((entry) => {
    if (!closing) {
      broadcastMessage(
        entry.matchId,
        JSON.stringify({
          type: "commentary",
          matchId: entry.matchId,
          commentary: entry
        })
      );
    }
  });
  const unsubscribeLeaderboard = onLeaderboard((matchId) => {
    // No need to query Postgres if nobody is connected to receive the update.
    if ((byMatch.get(matchId)?.size ?? 0) === 0) {
      return;
    }
    void getLeaderboard(matchId)
      .then((leaderboard) => {
        if (!closing) {
          broadcastMessage(
            matchId,
            JSON.stringify({ type: "leaderboard", matchId, leaderboard })
          );
        }
      })
      .catch((error: unknown) => {
        console.error(
          "Leaderboard broadcast failed:",
          error instanceof Error ? error.message : error
        );
      });
  });

  wss.on("connection", (ws: WebSocket, request: IncomingMessage) => {
    if (closing) {
      ws.close(1001, "Server shutting down");
      return;
    }

    const parsed = parseQuery(request);
    if (!parsed) {
      ws.close(1008, "Invalid query parameters");
      return;
    }

    const client: ClientConnection = {
      ws,
      matchId: parsed.matchId,
      // With since, stay in buffering mode until DB replay + buffer flush finish.
      mode: parsed.since === undefined ? "live" : "buffering",
      lastSeq: parsed.since ?? 0,
      buffer: [],
      isAlive: true
    };

    allClients.add(client);
    let group = byMatch.get(client.matchId);
    if (!group) {
      group = new Set();
      byMatch.set(client.matchId, group);
    }
    group.add(client);
    // Any connected WebSocket client keeps the simulator and database awake.
    options.idle?.watcherJoined();

    ws.on("pong", () => {
      client.isAlive = true;
    });
    ws.on("close", () => removeClient(client));
    ws.on("error", () => dropClient(client));

    if (parsed.since === undefined) {
      return;
    }

    const since = parsed.since;
    void (async () => {
      try {
        const result = await query<BallRow>(
          `SELECT ${BALL_COLUMNS}
           FROM balls
           WHERE match_id = $1 AND seq > $2
           ORDER BY seq ASC`,
          [client.matchId, since]
        );

        if (!allClients.has(client) || client.ws.readyState !== WebSocket.OPEN) {
          return;
        }

        for (const row of result.rows) {
          if (!allClients.has(client)) {
            return;
          }
          const ball = toBall(row);
          if (ball.seq <= client.lastSeq) {
            continue;
          }
          sendBall(client, ball, ballMessage(ball, true));
        }

        // Live balls that arrived during replay were buffered; send only new seqs.
        client.buffer.sort((a, b) => a.seq - b.seq);
        for (const ball of client.buffer) {
          if (!allClients.has(client)) {
            return;
          }
          if (ball.seq <= client.lastSeq) {
            continue;
          }
          sendBall(client, ball);
        }
        client.buffer = [];

        if (allClients.has(client)) {
          client.mode = "live";
        }
      } catch (error) {
        if (allClients.has(client)) {
          console.error("WebSocket replay failed:", error instanceof Error ? error.message : error);
          ws.close(1011, "Replay failed");
        }
      }
    })();
  });

  const onUpgrade = (request: IncomingMessage, socket: Duplex, head: Buffer): void => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname !== "/ws") {
      socket.destroy();
      return;
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit("connection", ws, request);
    });
  };
  server.on("upgrade", onUpgrade);

  // Ping/pong heartbeat plus slow-socket check.
  const heartbeat = setInterval(() => {
    for (const client of [...allClients]) {
      if (!client.isAlive || client.ws.bufferedAmount > MAX_BUFFERED_BYTES) {
        dropClient(client);
        continue;
      }
      client.isAlive = false;
      try {
        client.ws.ping();
      } catch {
        dropClient(client);
      }
    }
  }, HEARTBEAT_MS);
  heartbeat.unref();

  return {
    wss,
    watcherCount(matchId: string) {
      return byMatch.get(matchId)?.size ?? 0;
    },
    async close() {
      if (closing) {
        return;
      }
      closing = true;
      clearInterval(heartbeat);
      unsubscribe();
      unsubscribeChat();
      unsubscribeCommentary();
      unsubscribeLeaderboard();
      server.off("upgrade", onUpgrade);
      for (const client of [...allClients]) {
        client.ws.terminate();
        removeClient(client);
      }
      await new Promise<void>((resolve) => wss.close(() => resolve()));
    }
  };
}
