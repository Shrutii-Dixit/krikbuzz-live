import { readFileSync } from "node:fs";
import path from "node:path";
import bcrypt from "bcryptjs";
import { env } from "../config/env";
import { getPool } from "./pool";

// Works from both src/db (tsx) and dist/db (compiled).
const schemaPath = path.resolve(__dirname, "../../src/db/schema.sql");

export async function initDatabase(): Promise<void> {
  const pool = getPool();
  const schema = readFileSync(schemaPath, "utf8");
  await pool.query(schema);
  await seedAdmin();
  await seedDemoMatch();
}

async function seedAdmin(): Promise<void> {
  if (!env.ADMIN_EMAIL || !env.ADMIN_PASSWORD) {
    console.warn("ADMIN_EMAIL or ADMIN_PASSWORD missing; skipping admin seed");
    return;
  }

  const email = env.ADMIN_EMAIL.trim().toLowerCase();
  const passwordHash = await bcrypt.hash(env.ADMIN_PASSWORD, 10);

  // Upsert so the admin account always matches the env values.
  await getPool().query(
    `INSERT INTO users (email, password_hash, name, role)
     VALUES ($1, $2, $3, 'admin')
     ON CONFLICT (email) DO UPDATE
       SET password_hash = EXCLUDED.password_hash, role = 'admin'`,
    [email, passwordHash, "Admin"]
  );
}

async function seedDemoMatch(): Promise<void> {
  // Keep current_loop when the row already exists so restarts continue the loop count.
  await getPool().query(
    `INSERT INTO matches (id, name, current_loop)
     VALUES ('demo', 'Demo T20', 1)
     ON CONFLICT (id) DO NOTHING`
  );
}
