import { Router, type NextFunction, type Request, type Response } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { query } from "../db/pool";
import { signToken, type AuthUser, type Role } from "./tokens";

export const authRouter = Router();

const signupSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(6).max(100),
  name: z.string().trim().min(1).max(80)
});

const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1).max(100)
});

interface UserRow {
  id: number;
  email: string;
  name: string;
  role: Role;
  password_hash: string;
}

function toUser(row: Omit<UserRow, "password_hash">): AuthUser {
  return {
    id: Number(row.id),
    email: row.email,
    name: row.name,
    role: row.role
  };
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "23505";
}

// Express 4 does not forward rejected async handlers to the error middleware.
function handle(fn: (request: Request, response: Response) => Promise<void>) {
  return (request: Request, response: Response, next: NextFunction): void => {
    fn(request, response).catch(next);
  };
}

authRouter.post(
  "/signup",
  handle(async (request, response) => {
    const parsed = signupSchema.safeParse(request.body);
    if (!parsed.success) {
      response.status(400).json({ error: "Invalid input" });
      return;
    }

    // Zod strips unknown keys, and role is always hardcoded to fan below.
    const email = parsed.data.email.toLowerCase();
    const passwordHash = await bcrypt.hash(parsed.data.password, 10);

    try {
      const result = await query<Omit<UserRow, "password_hash">>(
        `INSERT INTO users (email, password_hash, name, role)
         VALUES ($1, $2, $3, 'fan')
         RETURNING id, email, name, role`,
        [email, passwordHash, parsed.data.name]
      );
      const user = toUser(result.rows[0]);
      response.json({ token: signToken(user), user });
    } catch (error) {
      if (isUniqueViolation(error)) {
        response.status(409).json({ error: "Email already registered" });
        return;
      }
      throw error;
    }
  })
);

authRouter.post(
  "/login",
  handle(async (request, response) => {
    const parsed = loginSchema.safeParse(request.body);
    if (!parsed.success) {
      response.status(400).json({ error: "Invalid input" });
      return;
    }

    const result = await query<UserRow>(
      `SELECT id, email, name, role, password_hash
       FROM users WHERE email = $1`,
      [parsed.data.email.toLowerCase()]
    );

    const row = result.rows[0];
    if (!row || !(await bcrypt.compare(parsed.data.password, row.password_hash))) {
      response.status(401).json({ error: "Invalid email or password" });
      return;
    }

    const user = toUser(row);
    response.json({ token: signToken(user), user });
  })
);
