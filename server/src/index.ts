import { createServer } from "node:http";
import { createApp } from "./app";
import { env, assertServerEnv } from "./config/env";
import { initDatabase } from "./db";
import { closePool } from "./db/pool";
import { generateOverCommentary } from "./commentary/service";
import { createSimulator, onOverEnd, type SimulatorHandle } from "./matches/simulator";
import { createIdleController, IDLE_PAUSE_AFTER_MS } from "./runtime/idle";
import { attachWebSocket } from "./ws/hub";

async function main(): Promise<void> {
  assertServerEnv();
  await initDatabase();

  let simulator: SimulatorHandle | null = null;
  const backgroundTasks = new Set<Promise<unknown>>();

  const idle = createIdleController({
    idleMs: IDLE_PAUSE_AFTER_MS,
    onPause: async () => {
      console.log(
        "No WebSocket or match API activity for 5 minutes; pausing simulator and database access"
      );
      if (simulator) {
        await simulator.pause();
      }
      // Let commentary queries started by the last ball finish before closing the pool.
      await Promise.allSettled([...backgroundTasks]);
      await closePool().catch((error: unknown) => {
        console.error(
          "Closing database pool while idle failed:",
          error instanceof Error ? error.message : error
        );
      });
    },
    onResume: () => {
      console.log("Activity resumed; waking simulator and database");
      if (simulator && simulator.isPaused()) {
        void simulator.resume().catch((error: unknown) => {
          console.error(
            "Resuming simulator failed:",
            error instanceof Error ? error.message : error
          );
        });
      }
    }
  });

  const app = createApp(idle);
  const server = createServer(app);
  const hub = attachWebSocket(server, { idle });

  // Fire-and-forget: commentary never delays ball storage or WebSocket delivery.
  const unsubscribeOverEnd = onOverEnd((info) => {
    const task = generateOverCommentary(info, {
      // Only spend LLM quota when someone is actually watching this match.
      hasWatchers: () => hub.watcherCount(info.matchId) > 0
    }).catch((error: unknown) => {
      console.error(
        "Commentary generation failed:",
        error instanceof Error ? error.message : error
      );
      return null;
    });
    backgroundTasks.add(task);
    void task.then(() => {
      backgroundTasks.delete(task);
    });
  });

  if (env.SIM_ENABLED) {
    simulator = await createSimulator("demo");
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

    idle.dispose();
    unsubscribeOverEnd();
    await idle.flush();
    if (simulator) {
      await simulator.stop();
    }
    await Promise.allSettled([...backgroundTasks]);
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
