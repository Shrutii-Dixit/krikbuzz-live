import { useEffect, useState, type FormEvent } from "react";

interface AskPanelProps {
  matchId: string;
  token: string | null;
  onUnauthorized?: () => void;
}

const SUGGESTED_QUESTIONS = [
  "What is the score?",
  "What is the current run rate?",
  "How many fours and sixes?",
  "How many balls are left?",
  "What happened in the last over?",
  "Give me a match summary"
];

export function AskPanel({ matchId, token, onUnauthorized }: AskPanelProps) {
  const [question, setQuestion] = useState("");
  const [askedQuestion, setAskedQuestion] = useState<string | null>(null);
  const [answer, setAnswer] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
  }, [token]);

  const ask = async (raw: string): Promise<void> => {
    const trimmed = raw.trim();
    if (!token || loading) {
      return;
    }
    if (trimmed.length < 1 || trimmed.length > 300) {
      setError("Question must be 1 to 300 characters.");
      return;
    }

    setQuestion(trimmed);
    setAskedQuestion(trimmed);
    setLoading(true);
    setError(null);
    setAnswer(null);
    try {
      const response = await fetch(`/api/matches/${encodeURIComponent(matchId)}/ask`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ question: trimmed })
      });
      const data = (await response.json().catch(() => ({}))) as {
        answer?: string;
        error?: string;
      };

      if (response.ok && typeof data.answer === "string") {
        setAnswer(data.answer);
        return;
      }
      if (response.status === 401) {
        onUnauthorized?.();
        setError("Session expired. Please log in again.");
        return;
      }
      if (response.status === 429) {
        setError(data.error ?? "Too many questions. Please wait a few seconds and try again.");
        return;
      }
      if (response.status === 400) {
        setError(data.error ?? "Question must be 1 to 300 characters.");
        return;
      }
      setError(data.error ?? "Could not get an answer.");
    } catch {
      setError("Network error. Try again.");
    } finally {
      setLoading(false);
    }
  };

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    void ask(question);
  };

  return (
    <section
      aria-label="Ask the match"
      className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 sm:p-5"
    >
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-base font-semibold text-white">Ask the match</h2>
        <p className="text-xs text-slate-500">Stored stats only</p>
      </div>

      <div className="mt-3 flex flex-wrap gap-1.5">
        {SUGGESTED_QUESTIONS.map((suggestion) => (
          <button
            key={suggestion}
            type="button"
            disabled={!token || loading}
            onClick={() => void ask(suggestion)}
            className="rounded-full border border-slate-700 bg-slate-950 px-2.5 py-1 text-[11px] font-medium text-slate-300 transition hover:border-emerald-500/60 hover:text-emerald-200 disabled:cursor-not-allowed disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
          >
            {suggestion}
          </button>
        ))}
      </div>

      {token ? (
        <form onSubmit={submit} className="mt-3 flex items-end gap-2">
          <label htmlFor="ask-question" className="sr-only">
            Ask a question about the match
          </label>
          <input
            id="ask-question"
            type="text"
            maxLength={300}
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            placeholder="Ask about the score, run rate…"
            autoComplete="off"
            className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder:text-slate-600 focus:border-emerald-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={loading || question.trim().length === 0}
            className="shrink-0 rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-emerald-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300"
          >
            {loading ? "Asking…" : "Ask"}
          </button>
        </form>
      ) : (
        <p className="mt-3 rounded-xl border border-slate-800 bg-slate-950 px-3 py-2.5 text-xs text-slate-400">
          Log in or sign up above to ask about the match.
        </p>
      )}

      <div className="mt-3">
        {loading ? (
          <div
            role="status"
            aria-live="polite"
            className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-3"
          >
            <p className="text-xs text-slate-400">Checking the stored match data…</p>
            <div className="mt-2 h-3 w-3/4 animate-pulse rounded bg-slate-800" />
          </div>
        ) : error ? (
          <div
            role="alert"
            className="rounded-xl border border-red-900/70 bg-red-950/30 px-3 py-3"
          >
            <p className="text-xs font-medium text-red-200">{error}</p>
            {askedQuestion && token ? (
              <button
                type="button"
                onClick={() => void ask(askedQuestion)}
                className="mt-2 rounded-lg border border-red-400/40 bg-red-500/10 px-3 py-1 text-xs font-semibold text-red-100 transition hover:bg-red-500/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-300"
              >
                Try again
              </button>
            ) : null}
          </div>
        ) : answer ? (
          <div
            role="status"
            aria-live="polite"
            className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-3"
          >
            <p className="text-xs font-semibold uppercase tracking-wide text-emerald-300">Answer</p>
            {/* Plain text only; React escapes the server text. */}
            <p className="mt-1 whitespace-pre-wrap break-words text-sm text-emerald-50">
              {answer}
            </p>
          </div>
        ) : (
          <div className="rounded-xl border border-dashed border-slate-700 px-4 py-4 text-center">
            <p className="text-xs text-slate-400">
              Pick a suggestion or type a question about this match.
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
