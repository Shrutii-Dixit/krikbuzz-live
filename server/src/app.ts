import express from "express";
import { existsSync } from "node:fs";
import path from "node:path";

export const app = express();

app.get("/api/health", (_request, response) => {
  response.json({ status: "ok" });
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
