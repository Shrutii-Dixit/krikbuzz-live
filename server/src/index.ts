import { app } from "./app";
import { env, assertServerEnv } from "./config/env";
import { initDatabase } from "./db";
import { startSimulator } from "./matches/simulator";

async function main(): Promise<void> {
  assertServerEnv();
  await initDatabase();
  startSimulator("demo");
  app.listen(env.PORT, () => {
    console.log(`Krikbuzz Live server listening on port ${env.PORT}`);
  });
}

main().catch((error: unknown) => {
  console.error("Failed to start server:", error instanceof Error ? error.message : error);
  process.exit(1);
});
