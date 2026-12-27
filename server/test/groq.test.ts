import { describe, expect, it, vi } from "vitest";

vi.mock("../src/config/env", () => ({
  env: { GROQ_API_KEY: undefined, GROQ_MODELS: undefined }
}));

import { callGroq } from "../src/ai/groq";

type FetchLike = typeof fetch;

function contentResponse(status: number, content: string): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => ({ choices: [{ message: { content } }] })
  } as Response;
}

const messages = [
  { role: "system" as const, content: "system" },
  { role: "user" as const, content: "hello" }
];

describe("callGroq", () => {
  it("returns null without calling fetch when key or models are missing", async () => {
    const fetchMock = vi.fn();
    const fetchImpl = fetchMock as unknown as FetchLike;

    expect(await callGroq(messages, { apiKey: undefined, models: ["m1"], fetchImpl })).toBeNull();
    expect(await callGroq(messages, { apiKey: "key", models: [], fetchImpl })).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("tries models in order and moves on after an error or 429", async () => {
    const modelsSeen: string[] = [];
    const fetchImpl: FetchLike = (async (_url: unknown, init?: { body?: string }) => {
      const body = JSON.parse(String(init?.body)) as { model: string };
      modelsSeen.push(body.model);
      if (body.model === "model-a") {
        return contentResponse(429, "");
      }
      if (body.model === "model-b") {
        throw new Error("network down");
      }
      return contentResponse(200, "Final line");
    }) as FetchLike;

    const result = await callGroq(messages, {
      apiKey: "test-key",
      models: ["model-a", "model-b", "model-c"],
      fetchImpl
    });

    expect(result).toBe("Final line");
    expect(modelsSeen).toEqual(["model-a", "model-b", "model-c"]);
  });

  it("returns null when every model fails", async () => {
    const fetchImpl: FetchLike = (async () => contentResponse(500, "")) as FetchLike;
    const result = await callGroq(messages, {
      apiKey: "test-key",
      models: ["model-a", "model-b"],
      fetchImpl
    });
    expect(result).toBeNull();
  });

  it("times out and falls back without hanging", async () => {
    const fetchImpl: FetchLike = ((_url: unknown, init?: { signal?: AbortSignal }) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      })) as FetchLike;

    const startedAt = Date.now();
    const result = await callGroq(messages, {
      apiKey: "test-key",
      models: ["model-a"],
      fetchImpl,
      timeoutMs: 25
    });

    expect(result).toBeNull();
    expect(Date.now() - startedAt).toBeLessThan(1000);
  });
});
