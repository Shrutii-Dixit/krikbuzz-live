import WebSocket from "ws";

const target = process.argv[2];
if (!target) {
  console.error("Usage: node scripts/loadtest.mjs <https://your-app-url>");
  process.exit(1);
}

const parsed = new URL(target);
const secure = parsed.protocol === "https:" || parsed.protocol === "wss:";
const httpBase = `${secure ? "https" : "http"}://${parsed.host}`;
const wsBase = `${secure ? "wss" : "ws"}://${parsed.host}`;

const CLIENT_COUNT = Number(process.env.LOADTEST_CLIENTS ?? 50);
const TEST_SECONDS = Number(process.env.LOADTEST_SECONDS ?? 12);
const MAX_DELAY_MS = Number(process.env.LOADTEST_MAX_DELAY_MS ?? 1000);
const MATCH_ID = process.env.LOADTEST_MATCH_ID ?? "demo";
const RECONNECT_GAP_MS = 3300;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function percentile(values, p) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, index)];
}

async function fetchBallsSince(seq) {
  const response = await fetch(
    `${httpBase}/api/matches/${encodeURIComponent(MATCH_ID)}/balls?since=${seq}`
  );
  if (!response.ok) {
    throw new Error(`GET /api/matches/${MATCH_ID}/balls returned ${response.status}`);
  }
  const data = await response.json();
  return (data.balls ?? []).map((ball) => ball.seq);
}

class LoadClient {
  constructor(index, onBall) {
    this.index = index;
    this.onBall = onBall;
    this.ws = null;
    this.lastSeq = 0;
    this.count = 0;
    this.receivedSeqs = new Set();
    this.duplicates = 0;
    this.delays = [];
    this.ignoreDelaySeqs = new Set();
    this.errors = 0;
  }

  connect(since) {
    this.lastSeq = since;
    const url = `${wsBase}/ws?matchId=${encodeURIComponent(MATCH_ID)}&since=${since}`;

    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      this.ws = ws;
      let settled = false;
      const timeout = setTimeout(() => {
        if (!settled) {
          settled = true;
          ws.terminate();
          reject(new Error(`Client ${this.index} open timed out`));
        }
      }, 15000);

      ws.on("open", () => {
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          resolve();
        }
      });

      ws.on("message", (data) => {
        let message;
        try {
          message = JSON.parse(data.toString());
        } catch {
          return;
        }
        if (!message || message.type !== "ball" || !Number.isInteger(message.seq)) {
          return;
        }

        const receivedAt = Date.now();
        // seq is global (BIGSERIAL), so another match can create gaps in this match's seqs.
        if (message.seq <= this.lastSeq) {
          this.duplicates += 1;
          return;
        }

        this.lastSeq = message.seq;
        this.count += 1;
        this.receivedSeqs.add(message.seq);

        const createdAt = Date.parse(message.createdAt);
        if (
          Number.isFinite(createdAt) &&
          !this.ignoreDelaySeqs.has(message.seq)
        ) {
          this.delays.push(receivedAt - createdAt);
        }

        this.onBall?.(this, message, receivedAt);
      });

      ws.on("error", (error) => {
        this.errors += 1;
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          reject(error);
        }
      });
    });
  }

  close() {
    const ws = this.ws;
    this.ws = null;
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
      ws.removeAllListeners();
      ws.on("error", () => undefined);
      ws.close();
    }
  }
}

async function waitFor(predicate, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await sleep(100);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

async function main() {
  const matchResponse = await fetch(`${httpBase}/api/matches/${encodeURIComponent(MATCH_ID)}`);
  if (!matchResponse.ok) {
    throw new Error(`GET /api/matches/${MATCH_ID} returned ${matchResponse.status}`);
  }
  const match = await matchResponse.json();
  const startSeq = Number(match.latestSeq ?? 0);
  console.log(`Target: ${httpBase}`);
  console.log(`Clients: ${CLIENT_COUNT}, match: ${MATCH_ID}, starting after seq ${startSeq}`);

  const timesBySeq = new Map();
  const clients = Array.from({ length: CLIENT_COUNT }, (_, index) => {
    return new LoadClient(index, (client, ball, receivedAt) => {
      // Skip the reconnect client so its replay does not distort fan-out spread.
      if (client.index === 0) return;
      const list = timesBySeq.get(ball.seq) ?? [];
      list.push(receivedAt);
      timesBySeq.set(ball.seq, list);
    });
  });

  await Promise.all(clients.map((client) => client.connect(startSeq)));
  console.log("All clients connected. Waiting for live balls...");

  const startedAt = Date.now();
  try {
    await waitFor(
      () => clients.every((client) => client.count > 0),
      12000,
      "first ball on all clients"
    );
  } catch (error) {
    for (const client of clients) client.close();
    throw error;
  }

  // Reconnect test: drop one client, miss balls while offline, replay from last seq.
  const reconnectClient = clients[0];
  const seqBeforeDrop = reconnectClient.lastSeq;
  const countBeforeDrop = reconnectClient.count;
  reconnectClient.close();

  await sleep(RECONNECT_GAP_MS);
  let offlineMissed = [];
  const offlineDeadline = Date.now() + 5000;
  while (Date.now() < offlineDeadline) {
    offlineMissed = await fetchBallsSince(seqBeforeDrop);
    if (offlineMissed.length > 0) break;
    await sleep(200);
  }

  reconnectClient.ignoreDelaySeqs = new Set(offlineMissed);
  await reconnectClient.connect(seqBeforeDrop);
  await waitFor(
    () => offlineMissed.every((seq) => reconnectClient.receivedSeqs.has(seq)),
    5000,
    "offline balls to replay after reconnect"
  );
  const reconnectReplayed = offlineMissed.filter((seq) =>
    reconnectClient.receivedSeqs.has(seq)
  ).length;
  const reconnectDuplicates = reconnectClient.duplicates;

  const endAt = startedAt + TEST_SECONDS * 1000;
  if (Date.now() < endAt) {
    await sleep(endAt - Date.now());
  }
  await sleep(200);

  for (const client of clients) client.close();
  await sleep(150);

  const maxSeq = Math.max(...clients.map((client) => client.lastSeq));
  const expectedSeqs = (await fetchBallsSince(startSeq)).filter((seq) => seq <= maxSeq);
  const globalReceived = new Set();
  const perClientMissing = [];
  for (const client of clients) {
    const missing = expectedSeqs.filter((seq) => !client.receivedSeqs.has(seq));
    if (missing.length > 0) {
      perClientMissing.push({ index: client.index, missing });
    }
    for (const seq of client.receivedSeqs) globalReceived.add(seq);
  }
  const globalMissing = expectedSeqs.filter((seq) => !globalReceived.has(seq));

  const allDelays = clients.flatMap((client) => client.delays);
  const averageDelay =
    allDelays.length === 0
      ? 0
      : Math.round(allDelays.reduce((sum, value) => sum + value, 0) / allDelays.length);
  const p95Delay = Math.round(percentile(allDelays, 95));
  const maxDelay = allDelays.length === 0 ? 0 : Math.round(Math.max(...allDelays));
  const overOneSecond = allDelays.filter((delay) => delay > MAX_DELAY_MS).length;

  let maxSpread = 0;
  for (const times of timesBySeq.values()) {
    if (times.length > 1) {
      maxSpread = Math.max(maxSpread, Math.max(...times) - Math.min(...times));
    }
  }

  const totalDuplicates = clients.reduce((sum, client) => sum + client.duplicates, 0);
  const clientMissingMax = perClientMissing.reduce(
    (max, item) => Math.max(max, item.missing.length),
    0
  );

  const reconnectOk =
    offlineMissed.length > 0 &&
    reconnectReplayed === offlineMissed.length &&
    reconnectDuplicates === 0 &&
    reconnectClient.count > countBeforeDrop;
  const pass =
    expectedSeqs.length > 0 &&
    overOneSecond === 0 &&
    perClientMissing.length === 0 &&
    globalMissing.length === 0 &&
    totalDuplicates === 0 &&
    reconnectOk;

  console.log(
    `Balls observed: ${expectedSeqs.length} match ball(s), seq ${Math.min(...expectedSeqs)}..${maxSeq}`
  );
  console.log(
    `Delivery delay (ball createdAt -> client): avg ${averageDelay}ms, p95 ${p95Delay}ms, max ${maxDelay}ms, over ${MAX_DELAY_MS}ms: ${overOneSecond}`
  );
  console.log(`Fan-out spread (first -> last client per ball): max ${maxSpread}ms`);
  console.log(
    `Missing seqs: per-client max ${clientMissingMax}, global ${globalMissing.length}, expected ${expectedSeqs.length}`
  );
  console.log(`Per-client missing clients: ${perClientMissing.length}`);
  console.log(`Duplicates: ${totalDuplicates}`);
  console.log(
    `Reconnect: ${reconnectOk ? "OK" : "FAIL"} (missed ${offlineMissed.length} seqs while offline, replayed ${reconnectReplayed}, duplicates on reconnect ${reconnectDuplicates})`
  );
  if (globalMissing.length > 0) {
    console.log(`Global missing sample: ${globalMissing.slice(0, 10).join(", ")}`);
  }
  if (perClientMissing.length > 0) {
    const first = perClientMissing[0];
    console.log(
      `Client missing sample: client ${first.index} missing ${first.missing.slice(0, 10).join(", ")}`
    );
  }
  console.log(`RESULT: ${pass ? "PASS" : "FAIL"}`);
  process.exit(pass ? 0 : 1);
}

main().catch((error) => {
  console.error(`LOADTEST FAILED: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
