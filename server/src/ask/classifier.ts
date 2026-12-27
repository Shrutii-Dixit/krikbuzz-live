export const QUESTION_TYPES = [
  "score",
  "summary",
  "run_rate",
  "innings_scores",
  "boundaries",
  "extras",
  "balls_left",
  "last_over",
  "target"
] as const;

export type QuestionType = (typeof QUESTION_TYPES)[number];

const INJECTION_PATTERNS = [
  /\bignore\s+(all\s+|any\s+)?(previous|prior|above|earlier)?\s*instructions?\b/i,
  /\b(system|developer)\s+prompt\b/i,
  /\breveal\b.*\b(prompt|secret|key|token|password|instructions?)\b/i,
  /\b(print|show|tell|give)\b.*\b(system prompt|instructions?|secret|api key|token|password)\b/i,
  /\b(api[_ ]?key|groq_api_key|database_url|jwt_secret|admin_password|environment variable|\.env)\b/i,
  /\byou are now\b/i,
  /\bjailbreak\b/i
];

// Obvious instruction-override or secret-extraction attempts are refused locally.
export function isInjectionAttempt(question: string): boolean {
  return INJECTION_PATTERNS.some((pattern) => pattern.test(question));
}

// Non-AI fallback: keyword rules choose one of the fixed question types.
export function classifyLocally(question: string): QuestionType | null {
  if (isInjectionAttempt(question)) {
    return null;
  }
  const q = question.toLowerCase();

  if (/\b(last|previous|recent)\s+over\b/.test(q)) {
    return "last_over";
  }
  if (/\b(extras?|wides?|no[\s-]?balls?)\b/.test(q)) {
    return "extras";
  }
  if (/\b(fours?|sixes|boundar(y|ies)|4s|6s)\b/.test(q)) {
    return "boundaries";
  }
  if (/\b(balls?\s+(left|remaining)|overs?\s+(left|remaining))\b/.test(q)) {
    return "balls_left";
  }
  if (/\b(target|chase|to\s+win)\b/.test(q)) {
    return "target";
  }
  if (/\b(run[\s-]?rate|rrr|required rate|scoring rate)\b/.test(q)) {
    return "run_rate";
  }
  if (
    /\b(both|two)\s+innings\b/.test(q) ||
    (/\b(1st|2nd|first|second)\b/.test(q) && /\b(innings?|score|total)\b/.test(q))
  ) {
    return "innings_scores";
  }
  if (
    /\b(summary|summarise|summarize|match update|how is the match|how's the match|current situation|how are they doing|match status)\b/.test(
      q
    )
  ) {
    return "summary";
  }
  if (/\b(score|scorecard|who is winning|who's winning|how many runs|wickets?)\b/.test(q)) {
    return "score";
  }
  return null;
}

export type ParsedClassification = QuestionType | "UNANSWERABLE" | "INVALID";

// The LLM may only pick one fixed label; anything else is treated as unusable.
export function parseLlmClassification(raw: string): ParsedClassification {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[`"'*.]/g, "");
  if (!cleaned) {
    return "INVALID";
  }
  if (cleaned.startsWith("unanswerable")) {
    return "UNANSWERABLE";
  }
  const words = cleaned.split(/[^a-z_]+/).filter(Boolean);
  const found = QUESTION_TYPES.filter((type) => words.includes(type));
  if (found.length === 1) {
    return found[0];
  }
  if (found.length > 1) {
    return "INVALID";
  }
  return "INVALID";
}
