import { env } from "../config/env";
import {
  modelCooldownRemainingMs,
  parseRetryAfterMs,
  reasoningEffortForModel,
  setModelCooldown
} from "../ai/groq";

// Local blocklist runs first so obvious abuse never reaches the LLM.
const BLOCKED_WORDS = new Set([
  "fuck",
  "fucking",
  "fucker",
  "motherfucker",
  "shit",
  "bullshit",
  "bitch",
  "bastard",
  "asshole",
  "dick",
  "dickhead",
  "cunt",
  "slut",
  "whore",
  "prick",
  "wanker",
  "twat",
  "piss",
  "nigga",
  "nigger",
  "faggot",
  "retard",
  "chink",
  "kike",
  "spic",
  "idiot",
  "moron",
  "imbecile",
  "stupid",
  "dumbass",
  "scumbag"
]);

const BLOCKED_PHRASES = [
  /\bkill\s+yourself\b/i,
  /\bkys\b/i,
  /\bgo\s+die\b/i,
  /\bdie\s+in\s+a\s+hole\b/i
];

export function isLocallyBlocked(text: string): boolean {
  const lower = text.toLowerCase();
  if (BLOCKED_PHRASES.some((pattern) => pattern.test(lower))) {
    return true;
  }
  const words = lower.match(/[a-z0-9]+/g) ?? [];
  return words.some((word) => BLOCKED_WORDS.has(word));
}

export interface LlmModerationConfig {
  apiKey?: string;
  models: string[];
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  now?: () => number;
}

const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
const MODERATION_TIMEOUT_MS = 3000;

function defaultConfig(): LlmModerationConfig {
  return {
    apiKey: env.GROQ_API_KEY,
    models: (env.GROQ_MODELS ?? "")
      .split(",")
      .map((model) => model.trim())
      .filter(Boolean),
    timeoutMs: MODERATION_TIMEOUT_MS
  };
}

// Returns true only when the model clearly says BLOCK. Any error, timeout or
// 429 moves on to the next model; if all fail the blocklist result stands.
export async function checkWithLlm(
  text: string,
  config: LlmModerationConfig = defaultConfig()
): Promise<boolean> {
  if (!config.apiKey || config.models.length === 0) {
    return false;
  }

  const fetchImpl = config.fetchImpl ?? fetch;
  const timeoutMs = config.timeoutMs ?? MODERATION_TIMEOUT_MS;
  const now = config.now ?? Date.now;

  for (const model of config.models) {
    const coolingRemaining = modelCooldownRemainingMs(model, now());
    if (coolingRemaining > 0) {
      console.warn(
        `Groq moderation model ${model} skipped: cooling down for ${Math.ceil(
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
          temperature: 0,
          // Reasoning models spend hidden tokens before writing ALLOW/BLOCK.
          max_tokens: 500,
          ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
          messages: [
            {
              role: "system",
              content:
                "You moderate a cricket fan chat. Reply with exactly BLOCK if the message contains abuse, harassment, hate, threats or spam; otherwise reply with exactly ALLOW."
            },
            { role: "user", content: text }
          ]
        }),
        signal: controller.signal
      });

      if (!response.ok) {
        if (response.status === 429) {
          let errorMessage: string | undefined;
          try {
            const body = (await response.json()) as { error?: { message?: string } };
            errorMessage = body?.error?.message;
          } catch {
            errorMessage = undefined;
          }
          const waitMs = parseRetryAfterMs(response.headers, errorMessage, now());
          setModelCooldown(model, waitMs, now());
          console.warn(
            `Groq moderation model ${model} rate limited (HTTP 429); cooling down for ${Math.ceil(
              waitMs / 1000
            )}s`
          );
        }
        continue;
      }

      const data = (await response.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const verdict = (data.choices?.[0]?.message?.content ?? "").trim().toUpperCase();
      if (verdict.startsWith("BLOCK")) {
        return true;
      }
      if (verdict.startsWith("ALLOW")) {
        return false;
      }
    } catch {
      // Timeout or network failure: try the next model, then fall back to allow.
    } finally {
      clearTimeout(timer);
    }
  }

  return false;
}

export async function moderateText(
  text: string
): Promise<{ blocked: boolean; source?: "blocklist" | "llm" }> {
  if (isLocallyBlocked(text)) {
    return { blocked: true, source: "blocklist" };
  }
  try {
    const blocked = await checkWithLlm(text);
    return blocked ? { blocked: true, source: "llm" } : { blocked: false };
  } catch {
    return { blocked: false };
  }
}
