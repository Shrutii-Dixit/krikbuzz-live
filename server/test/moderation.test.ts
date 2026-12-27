import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/config/env", () => ({
  env: { GROQ_API_KEY: undefined, GROQ_MODELS: undefined }
}));

import { resetGroqCooldowns } from "../src/ai/groq";
import { checkWithLlm, isLocallyBlocked, moderateText } from "../src/chat/moderation";

type FetchLike = typeof fetch;

function jsonResponse(status: number, content: string): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => ({ choices: [{ message: { content } }] })
  } as Response;
}

describe("chat moderation", () => {
  beforeEach(() => {
    resetGroqCooldowns();
  });

  it("blocks obvious abuse with the local blocklist", () => {
    expect(isLocallyBlocked("You are an IDIOT")).toBe(true);
    expect(isLocallyBlocked("fuck off")).toBe(true);
    expect(isLocallyBlocked("please kill yourself")).toBe(true);
    expect(isLocallyBlocked("Great shot, classic cricket!")).toBe(false);
    expect(isLocallyBlocked("What a six!")).toBe(false);
  });

  it("returns blocked from moderateText without calling the LLM when blocklisted", async () => {
    const result = await moderateText("you are stupid");
    expect(result).toEqual({ blocked: true, source: "blocklist" });
  });

  it("allows normal text when no LLM is configured", async () => {
    const result = await moderateText("What a match!");
    expect(result).toEqual({ blocked: false });
  });

  it("blocks when the LLM answers BLOCK and sends the configured model", async () => {
    const calls: Array<{ url: string; body: { model: string } }> = [];
    const fetchImpl: FetchLike = (async (url: unknown, init?: { body?: string }) => {
      calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
      return jsonResponse(200, "BLOCK");
    }) as FetchLike;

    const blocked = await checkWithLlm("spam spam spam", {
      apiKey: "test-key",
      models: ["model-a", "model-b"],
      fetchImpl
    });

    expect(blocked).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0].body.model).toBe("model-a");
  });

  it("allows when the LLM answers ALLOW", async () => {
    const fetchImpl: FetchLike = (async () => jsonResponse(200, "ALLOW")) as FetchLike;
    const blocked = await checkWithLlm("Well played", {
      apiKey: "test-key",
      models: ["model-a"],
      fetchImpl
    });
    expect(blocked).toBe(false);
  });

  it("tries the next model after an error or 429", async () => {
    const modelsSeen: string[] = [];
    const fetchImpl: FetchLike = (async (_url: unknown, init?: { body?: string }) => {
      const body = JSON.parse(String(init?.body)) as { model: string };
      modelsSeen.push(body.model);
      if (modelsSeen.length === 1) {
        return { ok: false, status: 429, json: async () => ({}) } as Response;
      }
      return jsonResponse(200, "ALLOW");
    }) as FetchLike;

    const blocked = await checkWithLlm("Hello", {
      apiKey: "test-key",
      models: ["model-a", "model-b"],
      fetchImpl
    });

    expect(blocked).toBe(false);
    expect(modelsSeen).toEqual(["model-a", "model-b"]);
  });

  it("skips a model during its 429 cooldown and sets reasoning_effort low for gpt-oss", async () => {
    let currentTime = 1_000_000;
    const calls: Array<{ body: { model: string; reasoning_effort?: string; max_tokens: number } }> =
      [];
    const fetchImpl: FetchLike = (async (_url: unknown, init?: { body?: string }) => {
      const body = JSON.parse(String(init?.body)) as {
        model: string;
        reasoning_effort?: string;
        max_tokens: number;
      };
      calls.push({ body });
      if (body.model === "openai/gpt-oss-120b") {
        return {
          ok: false,
          status: 429,
          headers: new Headers({ "retry-after": "90" }),
          json: async () => ({
            error: { code: "rate_limit_exceeded", message: "Rate limit reached" }
          })
        } as Response;
      }
      return jsonResponse(200, "ALLOW");
    }) as FetchLike;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    try {
      const config = {
        apiKey: "test-key",
        models: ["openai/gpt-oss-120b", "model-b"],
        fetchImpl,
        now: () => currentTime
      };
      expect(await checkWithLlm("Hello", config)).toBe(false);
      expect(calls.map((call) => call.body.model)).toEqual([
        "openai/gpt-oss-120b",
        "model-b"
      ]);
      expect(calls[0].body.reasoning_effort).toBe("low");
      expect(calls[0].body.max_tokens).toBeGreaterThanOrEqual(500);

      // Still inside the 90s cooldown: model-a is skipped.
      currentTime += 30_000;
      calls.length = 0;
      expect(await checkWithLlm("Hello again", config)).toBe(false);
      expect(calls.map((call) => call.body.model)).toEqual(["model-b"]);
    } finally {
      warn.mockRestore();
    }
  });

  it("falls back to allowed when the LLM times out", async () => {
    const fetchImpl: FetchLike = ((_url: unknown, init?: { signal?: AbortSignal }) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      })) as FetchLike;

    const startedAt = Date.now();
    const blocked = await checkWithLlm("Hello", {
      apiKey: "test-key",
      models: ["model-a"],
      fetchImpl,
      timeoutMs: 25
    });

    expect(blocked).toBe(false);
    expect(Date.now() - startedAt).toBeLessThan(1000);
  });

  it("does not call fetch without an API key or models", async () => {
    const fetchMock = vi.fn();
    const fetchImpl = fetchMock as unknown as FetchLike;

    expect(
      await checkWithLlm("Hello", { apiKey: undefined, models: ["m"], fetchImpl })
    ).toBe(false);
    expect(
      await checkWithLlm("Hello", { apiKey: "key", models: [], fetchImpl })
    ).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
