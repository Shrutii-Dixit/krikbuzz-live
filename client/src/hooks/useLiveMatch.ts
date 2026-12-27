import { useCallback, useEffect, useState } from "react";
import { applyBallToMatch } from "../lib/liveScore";
import type {
  Ball,
  BallMessage,
  ChatMessage,
  CommentaryEntry,
  LeaderboardEntry,
  MatchState
} from "../lib/types";

export type ConnectionStatus = "loading" | "connecting" | "live" | "reconnecting" | "error";
export type FeedStatus = "loading" | "ready" | "error";
export type ChatStatus = FeedStatus;

export interface LiveMatchState {
  match: MatchState | null;
  balls: Ball[];
  leaderboard: LeaderboardEntry[];
  chatMessages: ChatMessage[];
  chatStatus: ChatStatus;
  chatError: string | null;
  commentary: CommentaryEntry[];
  commentaryStatus: FeedStatus;
  commentaryError: string | null;
  status: ConnectionStatus;
  error: string | null;
  reload: () => void;
  addChatMessage: (message: ChatMessage) => void;
}

const MAX_BALLS = 60;
const MAX_CHAT_MESSAGES = 100;
const MAX_COMMENTARY_ENTRIES = 20;
const MAX_BACKOFF_MS = 15_000;

function appendChatMessage(previous: ChatMessage[], message: ChatMessage): ChatMessage[] {
  if (previous.some((item) => item.id === message.id)) {
    return previous;
  }
  return [...previous, message].slice(-MAX_CHAT_MESSAGES);
}

function upsertCommentary(previous: CommentaryEntry[], entry: CommentaryEntry): CommentaryEntry[] {
  const index = previous.findIndex(
    (item) =>
      item.id === entry.id ||
      (item.matchId === entry.matchId &&
        item.loop === entry.loop &&
        item.innings === entry.innings &&
        item.over === entry.over)
  );
  if (index >= 0) {
    const next = [...previous];
    next[index] = entry;
    return next;
  }
  return [...previous, entry].slice(-MAX_COMMENTARY_ENTRIES);
}

export function useLiveMatch(matchId: string): LiveMatchState {
  const [match, setMatch] = useState<MatchState | null>(null);
  const [balls, setBalls] = useState<Ball[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatStatus, setChatStatus] = useState<ChatStatus>("loading");
  const [chatError, setChatError] = useState<string | null>(null);
  const [commentary, setCommentary] = useState<CommentaryEntry[]>([]);
  const [commentaryStatus, setCommentaryStatus] = useState<FeedStatus>("loading");
  const [commentaryError, setCommentaryError] = useState<string | null>(null);
  const [status, setStatus] = useState<ConnectionStatus>("loading");
  const [error, setError] = useState<string | null>(null);
  const [loadToken, setLoadToken] = useState(0);

  const reload = useCallback(() => setLoadToken((value) => value + 1), []);
  const addChatMessage = useCallback((message: ChatMessage) => {
    setChatMessages((previous) => appendChatMessage(previous, message));
  }, []);

  useEffect(() => {
    let cancelled = false;
    let socket: WebSocket | null = null;
    let retryTimer: number | null = null;
    let attempt = 0;
    let connectedOnce = false;
    let lastSeq = 0;

    setMatch(null);
    setBalls([]);
    setLeaderboard([]);
    setChatMessages([]);
    setChatError(null);
    setChatStatus("loading");
    setCommentary([]);
    setCommentaryError(null);
    setCommentaryStatus("loading");
    setError(null);
    setStatus("loading");

    const clearRetry = (): void => {
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
        retryTimer = null;
      }
    };

    const scheduleReconnect = (): void => {
      if (cancelled) {
        return;
      }
      setStatus("reconnecting");
      const delay = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** Math.min(attempt, 4));
      attempt += 1;
      clearRetry();
      retryTimer = window.setTimeout(() => {
        retryTimer = null;
        connect();
      }, delay);
    };

    const connect = (): void => {
      if (cancelled) {
        return;
      }
      setStatus(attempt === 0 && !connectedOnce ? "connecting" : "reconnecting");
      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const url = `${protocol}//${window.location.host}/ws?matchId=${encodeURIComponent(
        matchId
      )}&since=${lastSeq}`;

      let ws: WebSocket;
      try {
        ws = new WebSocket(url);
      } catch {
        scheduleReconnect();
        return;
      }
      socket = ws;

      ws.onopen = () => {
        if (cancelled || socket !== ws) {
          return;
        }
        attempt = 0;
        connectedOnce = true;
        setStatus("live");
      };

      ws.onmessage = (event) => {
        if (cancelled || socket !== ws) {
          return;
        }

        let raw: unknown;
        try {
          raw = JSON.parse(String(event.data));
        } catch {
          return;
        }
        if (typeof raw !== "object" || raw === null) {
          return;
        }
        const message = raw as { type?: string; seq?: number; [key: string]: unknown };

        if (message.type === "leaderboard" && Array.isArray(message.leaderboard)) {
          setLeaderboard(message.leaderboard as LeaderboardEntry[]);
          return;
        }

        if (message.type === "chat" && typeof message.message === "object" && message.message !== null) {
          const chat = message.message as Partial<ChatMessage>;
          if (
            typeof chat.id === "number" &&
            typeof chat.matchId === "string" &&
            typeof chat.userId === "number" &&
            typeof chat.name === "string" &&
            typeof chat.text === "string" &&
            typeof chat.createdAt === "string"
          ) {
            setChatMessages((previous) => appendChatMessage(previous, chat as ChatMessage));
          }
          return;
        }

        if (
          message.type === "commentary" &&
          typeof message.commentary === "object" &&
          message.commentary !== null
        ) {
          const entry = message.commentary as Partial<CommentaryEntry>;
          if (
            typeof entry.id === "number" &&
            typeof entry.matchId === "string" &&
            typeof entry.loop === "number" &&
            typeof entry.innings === "number" &&
            typeof entry.over === "number" &&
            typeof entry.ball === "number" &&
            typeof entry.text === "string" &&
            typeof entry.createdAt === "string"
          ) {
            setCommentary((previous) => upsertCommentary(previous, entry as CommentaryEntry));
          }
          return;
        }

        if (message.type !== "ball" || typeof message.seq !== "number") {
          return;
        }

        const ball = message as unknown as BallMessage;
        if (ball.seq <= lastSeq) {
          return;
        }

        // seq is global (BIGSERIAL), so another match can create gaps in this match's seqs.
        lastSeq = ball.seq;
        setBalls((previous) => [ball, ...previous].slice(0, MAX_BALLS));
        setMatch((previous) => (previous ? applyBallToMatch(previous, ball) : previous));
      };

      ws.onclose = () => {
        if (cancelled || socket !== ws) {
          return;
        }
        socket = null;
        scheduleReconnect();
      };
    };

    async function load(): Promise<void> {
      try {
        const [matchResponse, leaderboardResponse] = await Promise.all([
          fetch(`/api/matches/${encodeURIComponent(matchId)}`),
          fetch(`/api/matches/${encodeURIComponent(matchId)}/leaderboard`)
        ]);
        if (!matchResponse.ok) {
          throw new Error(matchResponse.status === 404 ? "Match not found" : "Could not load match");
        }
        const data = (await matchResponse.json()) as MatchState;
        let entries: LeaderboardEntry[] = [];
        if (leaderboardResponse.ok) {
          entries = (await leaderboardResponse.json()) as LeaderboardEntry[];
        }
        if (cancelled) {
          return;
        }

        const recent = [...(data.recentBalls ?? [])].sort((a, b) => a.seq - b.seq);
        lastSeq = data.latestSeq ?? (recent.length > 0 ? recent[recent.length - 1].seq : 0);
        setMatch(data);
        setBalls([...recent].reverse().slice(0, MAX_BALLS));
        setLeaderboard(entries);
        connect();
      } catch (caught) {
        if (cancelled) {
          return;
        }
        setError(caught instanceof Error ? caught.message : "Could not load match");
        setStatus("error");
      }
    }

    async function loadChat(): Promise<void> {
      try {
        const response = await fetch(`/api/matches/${encodeURIComponent(matchId)}/chat`);
        if (!response.ok) {
          throw new Error(response.status === 404 ? "Match not found" : "Could not load chat");
        }
        const data = (await response.json()) as { messages?: ChatMessage[] };
        if (cancelled) {
          return;
        }
        setChatMessages(Array.isArray(data.messages) ? data.messages.slice(-MAX_CHAT_MESSAGES) : []);
        setChatStatus("ready");
      } catch (caught) {
        if (cancelled) {
          return;
        }
        setChatError(caught instanceof Error ? caught.message : "Could not load chat");
        setChatStatus("error");
      }
    }

    async function loadCommentary(): Promise<void> {
      try {
        const response = await fetch(`/api/matches/${encodeURIComponent(matchId)}/commentary`);
        if (!response.ok) {
          throw new Error(
            response.status === 404 ? "Match not found" : "Could not load commentary"
          );
        }
        const data = (await response.json()) as { commentary?: CommentaryEntry[] };
        if (cancelled) {
          return;
        }
        setCommentary(
          Array.isArray(data.commentary)
            ? data.commentary.slice(-MAX_COMMENTARY_ENTRIES)
            : []
        );
        setCommentaryStatus("ready");
      } catch (caught) {
        if (cancelled) {
          return;
        }
        setCommentaryError(
          caught instanceof Error ? caught.message : "Could not load commentary"
        );
        setCommentaryStatus("error");
      }
    }

    void load();
    void loadChat();
    void loadCommentary();

    return () => {
      cancelled = true;
      clearRetry();
      if (socket) {
        const ws = socket;
        socket = null;
        ws.onopen = null;
        ws.onmessage = null;
        ws.onclose = null;
        ws.onerror = null;
        ws.close();
      }
    };
  }, [matchId, loadToken]);

  return {
    match,
    balls,
    leaderboard,
    chatMessages,
    chatStatus,
    chatError,
    commentary,
    commentaryStatus,
    commentaryError,
    status,
    error,
    reload,
    addChatMessage
  };
}
