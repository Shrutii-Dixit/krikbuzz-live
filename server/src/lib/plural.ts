const IRREGULAR_PLURALS: Record<string, string> = {
  six: "sixes"
};

// Simple English plural helper for templates: "1 run", "0 runs", "2 sixes".
export function plural(count: number, singular: string): string {
  if (count === 1) {
    return `${count} ${singular}`;
  }
  return `${count} ${IRREGULAR_PLURALS[singular] ?? `${singular}s`}`;
}
