import { env } from "../config/env";

export interface GroqMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface GroqConfig {
  apiKey?: string;
  models: string[];
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  temperature?: number;
  maxTokens?: number;
  now?: () => number;
}

interface GroqResponseData {
  choices?: Array<{
    message?: { content?: string };
    finish_reason?: string;
  }>;
  usage?: {
    completion_tokens_details?: { reasoning_tokens?: number };
  };
  error?: {
    code?: string;
    type?: string;
    message?: string;
  };
}

const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
const DEFAULT_TIMEOUT_MS = 3000;
// Reasoning models (for example openai/gpt-oss-*) spend tokens on hidden
// reasoning before writing content, so a tiny cap can return empty content.
const DEFAULT_MAX_TOKENS = 500;
const DEFAULT_COOLDOWN_MS = 60_000;

// Model name -> epoch ms until which that model is skipped after a 429.
const modelCooldowns = new Map<string, number>();

export function reasoningEffortForModel(model: string): "low" | undefined {
  return model.toLowerCase().includes("gpt-oss") ? "low" : undefined;
}

export function modelCooldownRemainingMs(model: string, now = Date.now()): number {
  const until = modelCooldowns.get(model);
  if (until === undefined) {
    return 0;
  }
  if (until <= now) {
    modelCooldowns.delete(model);
    return 0;
  }
  return until - now;
}

export function isModelCoolingDown(model: string, now = Date.now()): boolean {
  return modelCooldownRemainingMs(model, now) > 0;
}

export function setModelCooldown(model: string, durationMs: number, now = Date.now()): void {
  const safeMs = Math.max(0, durationMs);
  if (safeMs > 0) {
    modelCooldowns.set(model, now + safeMs);
  }
}

export function resetGroqCooldowns(): void {
  modelCooldowns.clear();
}

// Retry-After can be seconds or an HTTP date; Groq error messages also include
// wording such as "Please try again in 2m59.952s". Fall back to 60s.
export function parseRetryAfterMs(
  headers: { get?: (name: string) => string | null } | undefined,
  errorMessage: string | undefined,
  now = Date.now()
): number {
  const raw = headers?.get?.("retry-after")?.trim();
  if (raw) {
    const seconds = Number(raw);
    if (Number.isFinite(seconds) && seconds >= 0) {
      return Math.round(seconds * 1000);
    }
    const date = Date.parse(raw);
    if (!Number.isNaN(date)) {
      return Math.max(0, date - now);
    }
  }

  if (errorMessage) {
    const match = errorMessage.match(/try again in\s+(?:(\d+)m)?\s*(?:(\d+(?:\.\d+)?)s)?/i);
    if (match && (match[1] !== undefined || match[2] !== undefined)) {
      const minutes = Number(match[1] ?? 0);
      const seconds = Number(match[2] ?? 0);
      if (Number.isFinite(minutes) && Number.isFinite(seconds)) {
        return Math.round((minutes * 60 + seconds) * 1000);
      }
    }
  }

  return DEFAULT_COOLDOWN_MS;
}

export function defaultGroqConfig(): GroqConfig {
  return {
    apiKey: env.GROQ_API_KEY,
    models: (env.GROQ_MODELS ?? "")
      .split(",")
      .map((model) => model.trim())
      .filter(Boolean),
    timeoutMs: DEFAULT_TIMEOUT_MS
  };
}

// Tries each model in order. Timeouts, errors and empty replies move to the
// next model; a 429 puts that model in a cooldown until Retry-After passes.
// Returns null when every model fails (callers use a non-AI fallback).
// Failure logs include model/status/reason only, never the API key or prompt.
export async function callGroq(
  messages: GroqMessage[],
  config: GroqConfig = defaultGroqConfig()
): Promise<string | null> {
  if (!config.apiKey) {
    console.warn("Groq skipped: GROQ_API_KEY is not set");
    return null;
  }
  if (config.models.length === 0) {
    console.warn("Groq skipped: GROQ_MODELS is not set");
    return null;
  }

  const fetchImpl = config.fetchImpl ?? fetch;
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxTokens = config.maxTokens ?? DEFAULT_MAX_TOKENS;
  const now = config.now ?? Date.now;

  for (const model of config.models) {
    const coolingRemaining = modelCooldownRemainingMs(model, now());
    if (coolingRemaining > 0) {
      console.warn(
        `Groq model ${model} skipped: cooling down for ${Math.ceil(
          coolingRemaining / 1000
        )}s after a 429`
      );
      continue;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const reasoningEffort = reasoningEffortForModel(model);
    try {
      const response = await fetchImpl(GROQ_URL, {
        method: "POST",
        headers: {
          authorization: `Bearer ${config.apiKey}`,
          "content-type": "application/json"
        },
        body: JSON.stringify({
          model,
          temperature: config.temperature ?? 0.2,
          max_tokens: maxTokens,
          ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
          messages
        }),
        signal: controller.signal
      });

      if (!response.ok) {
        let errorCode: string | undefined;
        let errorMessage: string | undefined;
        try {
          const errorBody = (await response.json()) as GroqResponseData;
          errorCode = errorBody.error?.code ?? errorBody.error?.type;
          errorMessage = errorBody.error?.message;
        } catch {
          errorCode = undefined;
          errorMessage = undefined;
        }

        if (response.status === 429) {
          const waitMs = parseRetryAfterMs(response.headers, errorMessage, now());
          setModelCooldown(model, waitMs, now());
          console.warn(
            `Groq model ${model} rate limited (HTTP 429${
              errorCode ? `, ${errorCode}` : ""
            }); cooling down for ${Math.ceil(waitMs / 1000)}s`
          );
        } else {
          console.warn(
            `Groq model ${model} failed with HTTP ${response.status}${
              errorCode ? ` (${errorCode})` : ""
            }`
          );
        }
        continue;
      }

      const data = (await response.json()) as GroqResponseData;
      const choice = data.choices?.[0];
      const content = choice?.message?.content?.trim();
      if (content) {
        return content;
      }

      const details: string[] = [];
      if (choice?.finish_reason) {
        details.push(`finish_reason=${choice.finish_reason}`);
      }
      const reasoningTokens = data.usage?.completion_tokens_details?.reasoning_tokens;
      if (typeof reasoningTokens === "number") {
        details.push(`reasoning_tokens=${reasoningTokens}`);
      }
      console.warn(
        `Groq model ${model} returned empty content${
          details.length > 0 ? ` (${details.join(", ")})` : ""
        }`
      );
    } catch (error) {
      if (controller.signal.aborted) {
        console.warn(`Groq model ${model} timed out after ${timeoutMs}ms`);
      } else {
        const message = error instanceof Error ? error.message : String(error);
        console.warn(`Groq model ${model} request failed: ${message}`);
      }
    } finally {
      clearTimeout(timer);
    }
  }

  console.warn(`Groq: all ${config.models.length} configured model(s) failed; using fallback`);
  return null;
}
