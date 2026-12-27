import path from "node:path";
import dotenv from "dotenv";
import { z } from "zod";

// Always load the repo-root .env, even when npm runs a workspace script from /server.
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });

const envSchema = z.object({
  DATABASE_URL: z.string().optional(),
  JWT_SECRET: z.string().optional(),
  GROQ_API_KEY: z.string().optional(),
  GROQ_MODELS: z.string().optional(),
  ADMIN_EMAIL: z.string().optional(),
  ADMIN_PASSWORD: z.string().optional(),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  // Set SIM_ENABLED=false for local checks against the shared database.
  SIM_ENABLED: z
    .string()
    .optional()
    .default("true")
    .transform((value) => value.trim().toLowerCase() !== "false")
});

export const env = envSchema.parse(process.env);

// Checked in index.ts so tests that import app.ts do not need a database.
export function assertServerEnv(): void {
  const missing = (["DATABASE_URL", "JWT_SECRET"] as const).filter((key) => !env[key]);
  if (missing.length > 0) {
    throw new Error(`Missing required environment variables: ${missing.join(", ")}`);
  }
}
