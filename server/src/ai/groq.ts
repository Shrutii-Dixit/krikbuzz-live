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

const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
const DEFAULT_TIMEOUT_MS = 3000;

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
export async function callGroq(
  messages: GroqMessage[],
  config: GroqConfig = defaultGroqConfig()
): Promise<string | null> {
  if (!config.apiKey || config.models.length === 0) {
    return null;
  }

  const fetchImpl = config.fetchImpl ?? fetch;
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;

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
          max_tokens: config.maxTokens ?? 120,
          messages
        }),
        signal: controller.signal
      });

      if (!response.ok) {
        continue;
      }

      const data = (await response.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const content = data.choices?.[0]?.message?.content?.trim();
      if (content) {
        return content;
      }
    } catch {
      // Timeout or network failure: try the next model.
    } finally {
      clearTimeout(timer);
    }
  }

  return null;
}
