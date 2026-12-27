const MAX_CACHED_ANSWERS = 500;

// Key includes the latest ball seq, so a new ball naturally invalidates old answers.
const answers = new Map<string, string>();

export function normalizeQuestion(question: string): string {
  return question
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[?!.]+$/g, "");
}

function cacheKey(matchId: string, latestSeq: number, question: string): string {
  return `${matchId}:${latestSeq}:${normalizeQuestion(question)}`;
}

export function getCachedAnswer(
  matchId: string,
  latestSeq: number,
  question: string
): string | null {
  return answers.get(cacheKey(matchId, latestSeq, question)) ?? null;
}

export function setCachedAnswer(
  matchId: string,
  latestSeq: number,
  question: string,
  answer: string
): void {
  if (answers.size >= MAX_CACHED_ANSWERS) {
    const oldest = answers.keys().next().value;
    if (oldest !== undefined) {
      answers.delete(oldest);
    }
  }
  answers.set(cacheKey(matchId, latestSeq, question), answer);
}

export function resetAskCache(): void {
  answers.clear();
}
