import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import bcrypt from "bcryptjs";

const { queryMock } = vi.hoisted(() => {
  if (!process.env.JWT_SECRET) {
    process.env.JWT_SECRET = "test-secret";
  }
  return { queryMock: vi.fn() };
});

vi.mock("../src/db/pool", () => ({
  query: queryMock,
  getPool: vi.fn(),
  closePool: vi.fn()
}));

import { app } from "../src/app";
import { verifyToken } from "../src/auth/tokens";

describe("auth routes", () => {
  beforeEach(() => {
    queryMock.mockReset();
  });

  it("signs up a fan, ignores a role field and hashes the password", async () => {
    queryMock.mockResolvedValueOnce({
      rows: [{ id: 1, email: "fan@example.com", name: "Fan", role: "fan" }],
      rowCount: 1
    });

    const response = await request(app).post("/api/auth/signup").send({
      email: "Fan@Example.com",
      password: "password123",
      name: "Fan",
      role: "admin"
    });

    expect(response.status).toBe(200);
    expect(response.body.user).toEqual({
      id: 1,
      email: "fan@example.com",
      name: "Fan",
      role: "fan"
    });
    expect(typeof response.body.token).toBe("string");
    expect(verifyToken(response.body.token).role).toBe("fan");
    expect(response.body.user.password_hash).toBeUndefined();

    const [sql, params] = queryMock.mock.calls[0];
    expect(sql).toContain("'fan'");
    expect(params[0]).toBe("fan@example.com");
    expect(params[1]).not.toBe("password123");
    expect(await bcrypt.compare("password123", params[1])).toBe(true);
  });

  it("rejects invalid signup input", async () => {
    const response = await request(app).post("/api/auth/signup").send({
      email: "not-an-email",
      password: "123",
      name: ""
    });

    expect(response.status).toBe(400);
    expect(queryMock).not.toHaveBeenCalled();
  });

  it("returns 409 for a duplicate email", async () => {
    queryMock.mockRejectedValueOnce(Object.assign(new Error("duplicate"), { code: "23505" }));

    const response = await request(app).post("/api/auth/signup").send({
      email: "fan@example.com",
      password: "password123",
      name: "Fan"
    });

    expect(response.status).toBe(409);
  });

  it("logs in with the correct password and returns a token", async () => {
    const passwordHash = await bcrypt.hash("password123", 4);
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          id: 2,
          email: "fan@example.com",
          name: "Fan",
          role: "fan",
          password_hash: passwordHash
        }
      ],
      rowCount: 1
    });

    const response = await request(app).post("/api/auth/login").send({
      email: "fan@example.com",
      password: "password123"
    });

    expect(response.status).toBe(200);
    expect(response.body.user.role).toBe("fan");
    expect(verifyToken(response.body.token).id).toBe(2);
  });

  it("rejects a wrong password or unknown email with 401", async () => {
    const passwordHash = await bcrypt.hash("correct-password", 4);
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          id: 2,
          email: "fan@example.com",
          name: "Fan",
          role: "fan",
          password_hash: passwordHash
        }
      ],
      rowCount: 1
    });

    const wrongPassword = await request(app).post("/api/auth/login").send({
      email: "fan@example.com",
      password: "wrong-password"
    });
    expect(wrongPassword.status).toBe(401);
    expect(wrongPassword.body.token).toBeUndefined();

    queryMock.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    const unknownUser = await request(app).post("/api/auth/login").send({
      email: "missing@example.com",
      password: "password123"
    });
    expect(unknownUser.status).toBe(401);
  });
});
