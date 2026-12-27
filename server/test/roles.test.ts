import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";

const { bowlBallMock } = vi.hoisted(() => {
  if (!process.env.JWT_SECRET) {
    process.env.JWT_SECRET = "test-secret";
  }
  return { bowlBallMock: vi.fn() };
});

vi.mock("../src/matches/simulator", () => ({
  bowlBall: bowlBallMock,
  startSimulator: vi.fn()
}));

import { app } from "../src/app";
import { signToken, type AuthUser } from "../src/auth/tokens";

function tokenFor(role: AuthUser["role"]): string {
  return signToken({
    id: role === "admin" ? 1 : 2,
    email: `${role}@example.com`,
    name: role,
    role
  });
}

describe("role enforcement on POST /api/matches/:id/simulate", () => {
  beforeEach(() => {
    bowlBallMock.mockReset();
  });

  it("returns 401 without a token", async () => {
    const response = await request(app).post("/api/matches/demo/simulate");
    expect(response.status).toBe(401);
    expect(bowlBallMock).not.toHaveBeenCalled();
  });

  it("returns 401 for a malformed or invalid token", async () => {
    const badHeader = await request(app)
      .post("/api/matches/demo/simulate")
      .set("Authorization", "Bearer not-a-real-token");
    expect(badHeader.status).toBe(401);

    const noBearer = await request(app)
      .post("/api/matches/demo/simulate")
      .set("Authorization", "Basic abc");
    expect(noBearer.status).toBe(401);
    expect(bowlBallMock).not.toHaveBeenCalled();
  });

  it("returns 403 for a fan token", async () => {
    const response = await request(app)
      .post("/api/matches/demo/simulate")
      .set("Authorization", `Bearer ${tokenFor("fan")}`);

    expect(response.status).toBe(403);
    expect(bowlBallMock).not.toHaveBeenCalled();
  });

  it("allows an admin token to bowl one ball", async () => {
    bowlBallMock.mockResolvedValueOnce({ seq: 7, matchId: "demo" });

    const response = await request(app)
      .post("/api/matches/demo/simulate")
      .set("Authorization", `Bearer ${tokenFor("admin")}`);

    expect(response.status).toBe(200);
    expect(bowlBallMock).toHaveBeenCalledWith("demo");
    expect(response.body.ball.seq).toBe(7);
  });
});
