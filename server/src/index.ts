import { createServer } from "node:http";
import { app } from "./app";
import { env, assertServerEnv } from "./config/env";
import { initDatabase } from "./db";
import { closePool } from "./db/pool";
import { generateOverCommentary } from "./commentary/service";
import { onOverEnd, startSimulator } from "./matches/simulator";
import { attachWebSocket } from "./ws/hub";

async function main(): Promise<void> {
  assertServerEnv();
  await initDatabase();

  const server = createServer(app);
  const hub = attachWebSocket(server);

  // Fire-and-forget: commentary never delays ball storage or WebSocket delivery.
  const unsubscribeOverEnd = onOverEnd((info) => {
    void generateOverCommentary(info, {
      // Only spend LLM quota when someone is actually watching this match.
      hasWatchers: () => hub.watcherCount(info.matchId) > 0
    }).catch((error: unknown) => {
      console.error(
        "Commentary generation failed:",
        error instanceof Error ? error.message : error
      );
    });
  });

  let stopSimulator: (() => Promise<void>) | null = null;
  if (env.SIM_ENABLED) {
    stopSimulator = await startSimulator("demo");
  } else {
    console.log("Simulator disabled (SIM_ENABLED=false); admin simulate still works");
  }

  server.listen(env.PORT, () => {
    console.log(`Krikbuzz Live server listening on port ${env.PORT}`);
  });

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    console.log(`Shutting down (${signal})`);

    unsubscribeOverEnd();
    if (stopSimulator) {
      await stopSimulator();
    }
    await hub.close().catch(() => undefined);
    server.close();
    server.closeAllConnections?.();
    await closePool().catch(() => undefined);
    process.exit(0);
  };

  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

main().catch((error: unknown) => {
  console.error("Failed to start server:", error instanceof Error ? error.message : error);
  process.exit(1);
});
