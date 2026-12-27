import { useEffect, useRef, useState, type FormEvent } from "react";
import type { ChatMessage } from "../lib/types";
import type { ChatStatus } from "../hooks/useLiveMatch";

interface ChatPanelProps {
  matchId: string;
  token: string | null;
  messages: ChatMessage[];
  status: ChatStatus;
  error: string | null;
  onRetry: () => void;
  onMessage: (message: ChatMessage) => void;
  onUnauthorized?: () => void;
}

function formatTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function ChatPanel({
  matchId,
  token,
  messages,
  status,
  error,
  onRetry,
  onMessage,
  onUnauthorized
}: ChatPanelProps) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const listRef = useRef<HTMLOListElement>(null);

  useEffect(() => {
    const list = listRef.current;
    if (list) {
      list.scrollTop = list.scrollHeight;
    }
  }, [messages.length]);

  useEffect(() => {
    setSendError(null);
  }, [token]);

  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const trimmed = text.trim();
    if (!token || sending) {
      return;
    }
    if (trimmed.length < 1 || trimmed.length > 200) {
      setSendError("Message must be 1 to 200 characters.");
      return;
    }

    setSending(true);
    setSendError(null);
    try {
      const response = await fetch(`/api/matches/${encodeURIComponent(matchId)}/chat`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ text: trimmed })
      });
      const data = (await response.json().catch(() => ({}))) as {
        message?: ChatMessage;
        error?: string;
      };

      if (response.ok && data.message) {
        onMessage(data.message);
        setText("");
        return;
      }
      if (response.status === 401) {
        onUnauthorized?.();
        setSendError("Session expired. Please log in again.");
        return;
      }
      if (response.status === 422) {
        setSendError(data.error ?? "Message blocked by moderation. Please keep chat friendly.");
        return;
      }
      if (response.status === 429) {
        setSendError(data.error ?? "Slow down: 5 messages per 10 seconds.");
        return;
      }
      if (response.status === 400) {
        setSendError(data.error ?? "Message must be 1 to 200 characters.");
        return;
      }
      setSendError(data.error ?? "Could not send message.");
    } catch {
      setSendError("Network error. Try again.");
    } finally {
      setSending(false);
    }
  };

  return (
    <section
      aria-label="Fan chat"
      className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 sm:p-5"
    >
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-base font-semibold text-white">Fan chat</h2>
        <p className="text-xs text-slate-500">5 msgs / 10 s · Be kind</p>
      </div>

      {status === "loading" ? (
        <div role="status" aria-live="polite" className="mt-4 space-y-2">
          <span className="sr-only">Loading chat…</span>
          <div className="h-14 animate-pulse rounded-xl bg-slate-800/70" />
          <div className="h-14 animate-pulse rounded-xl bg-slate-800/50" />
        </div>
      ) : status === "error" ? (
        <div
          role="alert"
          className="mt-4 rounded-xl border border-red-900/70 bg-red-950/30 px-4 py-4 text-center"
        >
          <p className="text-sm font-medium text-red-200">Could not load chat</p>
          <p className="mt-1 text-xs text-red-300/80">{error ?? "Something went wrong."}</p>
          <button
            type="button"
            onClick={onRetry}
            className="mt-3 rounded-lg border border-red-400/40 bg-red-500/10 px-3 py-1.5 text-xs font-semibold text-red-100 transition hover:bg-red-500/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-300"
          >
            Try again
          </button>
        </div>
      ) : messages.length === 0 ? (
        <div className="mt-4 rounded-xl border border-dashed border-slate-700 px-4 py-6 text-center">
          <p className="text-sm font-medium text-slate-300">No messages yet</p>
          <p className="mt-1 text-xs text-slate-500">Be the first to cheer for your team.</p>
        </div>
      ) : (
        <ol
          ref={listRef}
          aria-label="Chat messages"
          aria-live="polite"
          className="mt-4 max-h-80 space-y-2 overflow-y-auto pr-1"
        >
          {messages.map((item) => (
            <li
              key={item.id}
              className="rounded-xl border border-slate-800 bg-slate-900 px-3 py-2"
            >
              <div className="flex items-baseline justify-between gap-2">
                <span className="truncate text-xs font-semibold text-emerald-300">
                  {item.name}
                </span>
                <time className="shrink-0 text-[11px] text-slate-500" dateTime={item.createdAt}>
                  {formatTime(item.createdAt)}
                </time>
              </div>
              {/* React escapes text, so messages render as plain text only. */}
              <p className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-100">
                {item.text}
              </p>
            </li>
          ))}
        </ol>
      )}

      {token ? (
        <form onSubmit={(event) => void submit(event)} className="mt-4 space-y-2">
          <label htmlFor="chat-message" className="sr-only">
            Chat message
          </label>
          <div className="flex items-end gap-2">
            <input
              id="chat-message"
              type="text"
              maxLength={200}
              value={text}
              onChange={(event) => setText(event.target.value)}
              placeholder="Say something friendly…"
              autoComplete="off"
              aria-describedby="chat-counter"
              className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder:text-slate-600 focus:border-emerald-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={sending || text.trim().length === 0}
              className="shrink-0 rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-emerald-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300"
            >
              {sending ? "Sending…" : "Send"}
            </button>
          </div>
          <p id="chat-counter" className="text-right text-[11px] text-slate-500">
            {text.trim().length}/200
          </p>
        </form>
      ) : (
        <p className="mt-4 rounded-xl border border-slate-800 bg-slate-950 px-3 py-2.5 text-xs text-slate-400">
          Log in or sign up above to join the fan chat.
        </p>
      )}

      {sendError ? (
        <p role="alert" className="mt-2 text-xs font-medium text-red-300">
          {sendError}
        </p>
      ) : null}
    </section>
  );
}
