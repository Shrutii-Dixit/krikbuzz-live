import jwt from "jsonwebtoken";
import { env } from "../config/env";

export type Role = "fan" | "admin";

export interface AuthUser {
  id: number;
  email: string;
  name: string;
  role: Role;
}

function secret(): string {
  if (!env.JWT_SECRET) {
    throw new Error("JWT_SECRET is required");
  }
  return env.JWT_SECRET;
}

export function signToken(user: AuthUser): string {
  return jwt.sign(
    { email: user.email, name: user.name, role: user.role },
    secret(),
    { subject: String(user.id), expiresIn: "7d" }
  );
}

export function verifyToken(token: string): AuthUser {
  const payload = jwt.verify(token, secret());
  if (typeof payload === "string" || payload.sub === undefined) {
    throw new Error("Invalid token");
  }

  const role = payload.role;
  if (role !== "fan" && role !== "admin") {
    throw new Error("Invalid token role");
  }

  const id = Number(payload.sub);
  if (!Number.isInteger(id) || id <= 0) {
    throw new Error("Invalid token subject");
  }

  return {
    id,
    email: typeof payload.email === "string" ? payload.email : "",
    name: typeof payload.name === "string" ? payload.name : "",
    role
  };
}
