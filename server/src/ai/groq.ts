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
  };
}

const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
const DEFAULT_TIMEOUT_MS = 3000;
// Reasoning models (for example openai/gpt-oss-*) spend tokens on hidden
// reasoning before writing content, so a tiny cap can return empty content.
const DEFAULT_MAX_TOKENS = 500;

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

// Tries each model in order. Timeouts, errors, 429s and empty replies move to the
// next model; returns null when every model fails (callers use a template fallback).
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

  for (const model of config.models) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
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
          messages
        }),
        signal: controller.signal
      });

      if (!response.ok) {
        let errorCode: string | undefined;
        try {
          const errorBody = (await response.json()) as GroqResponseData;
          errorCode = errorBody.error?.code ?? errorBody.error?.type;
        } catch {
          errorCode = undefined;
        }
        console.warn(
          `Groq model ${model} failed with HTTP ${response.status}${
            errorCode ? ` (${errorCode})` : ""
          }`
        );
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
