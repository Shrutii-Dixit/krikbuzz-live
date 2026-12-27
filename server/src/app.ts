import express, { type NextFunction, type Request, type Response } from "express";
import { existsSync } from "node:fs";
import path from "node:path";
import { askRouter } from "./ask/routes";
import { authRouter } from "./auth/routes";
import { chatRouter } from "./chat/routes";
import { commentaryRouter } from "./commentary/routes";
import { matchesRouter } from "./matches/routes";

export const app = express();

app.use(express.json());

app.get("/api/health", (_request, response) => {
  response.json({ status: "ok" });
});

app.use("/api/auth", authRouter);
app.use("/api/matches", matchesRouter);
app.use("/api/matches", chatRouter);
app.use("/api/matches", commentaryRouter);
app.use("/api/matches", askRouter);

app.use("/api", (_request, response) => {
  response.status(404).json({ error: "Not found" });
});

const clientBuild = path.resolve(__dirname, "..", "..", "client", "dist");
const clientIndex = path.join(clientBuild, "index.html");

app.use(express.static(clientBuild));
app.get("*", (_request, response) => {
  if (existsSync(clientIndex)) {
    response.sendFile(clientIndex);
    return;
  }

  response.sendStatus(404);
});

// Handle thrown route errors and malformed JSON bodies.
app.use((error: unknown, _request: Request, response: Response, _next: NextFunction) => {
  if (
    typeof error === "object" &&
    error !== null &&
    "type" in error &&
    error.type === "entity.parse.failed"
  ) {
    response.status(400).json({ error: "Invalid JSON body" });
    return;
  }

  console.error(error);
  response.status(500).json({ error: "Internal server error" });
});
