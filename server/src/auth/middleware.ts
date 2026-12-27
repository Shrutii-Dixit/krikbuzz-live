import type { NextFunction, Request, Response } from "express";
import { verifyToken, type AuthUser } from "./tokens";

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export function requireAuth(request: Request, response: Response, next: NextFunction): void {
  const header = request.headers.authorization;
  if (!header?.startsWith("Bearer ")) {
    response.status(401).json({ error: "Unauthorized" });
    return;
  }

  const token = header.slice("Bearer ".length).trim();
  if (!token) {
    response.status(401).json({ error: "Unauthorized" });
    return;
  }

  try {
    request.user = verifyToken(token);
    next();
  } catch {
    response.status(401).json({ error: "Unauthorized" });
  }
}

export function requireAdmin(request: Request, response: Response, next: NextFunction): void {
  if (!request.user) {
    response.status(401).json({ error: "Unauthorized" });
    return;
  }

  if (request.user.role !== "admin") {
    response.status(403).json({ error: "Forbidden" });
    return;
  }

  next();
}
