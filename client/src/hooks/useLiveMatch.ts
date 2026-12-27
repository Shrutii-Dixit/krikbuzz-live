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

export interface LiveBallEvent {
  ball: Ball;
  seq: number;
}

export interface LiveMatchState {
  match: MatchState | null;
  balls: Ball[];
  leaderboard: LeaderboardEntry[];
  leaderboardStatus: FeedStatus;
  leaderboardError: string | null;
  chatMessages: ChatMessage[];
  chatStatus: ChatStatus;
  chatError: string | null;
  commentary: CommentaryEntry[];
  commentaryStatus: FeedStatus;
  commentaryError: string | null;
  liveBall: LiveBallEvent | null;
  status: ConnectionStatus;
  error: string | null;
  reload: () => void;
  addChatMessage: (message: ChatMessage) => void;
}

const MAX_BALLS = 60;
const MAX_CHAT_MESSAGES = 100;
const MAX_COMMENTARY_ENTRIES = 20;
const MAX_BACKOFF_MS = 15_000;
const SCORECARD_STORAGE_PREFIX = "krikbuzz-scorecard:";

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

function readCachedMatch(matchId: string): MatchState | null {
  try {
    const raw = window.localStorage.getItem(`${SCORECARD_STORAGE_PREFIX}${matchId}`);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as Partial<MatchState>;
    if (
      parsed.id === matchId &&
      typeof parsed.loop === "number" &&
      typeof parsed.innings === "number" &&
      parsed.score &&
      typeof parsed.score.runs === "number" &&
      typeof parsed.score.wickets === "number"
    ) {
      return parsed as MatchState;
    }
  } catch {
    // Storage can be blocked or corrupt; fall through to the normal error state.
  }
  return null;
}

export function useLiveMatch(matchId: string): LiveMatchState {
  const [match, setMatch] = useState<MatchState | null>(null);
  const [balls, setBalls] = useState<Ball[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [leaderboardStatus, setLeaderboardStatus] = useState<FeedStatus>("loading");
  const [leaderboardError, setLeaderboardError] = useState<string | null>(null);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatStatus, setChatStatus] = useState<ChatStatus>("loading");
  const [chatError, setChatError] = useState<string | null>(null);
  const [commentary, setCommentary] = useState<CommentaryEntry[]>([]);
  const [commentaryStatus, setCommentaryStatus] = useState<FeedStatus>("loading");
  const [commentaryError, setCommentaryError] = useState<string | null>(null);
  const [liveBall, setLiveBall] = useState<LiveBallEvent | null>(null);
  const [status, setStatus] = useState<ConnectionStatus>("loading");
  const [error, setError] = useState<string | null>(null);
  const [loadToken, setLoadToken] = useState(0);

  const reload = useCallback(() => setLoadToken((value) => value + 1), []);
  const addChatMessage = useCallback((message: ChatMessage) => {
    setChatMessages((previous) => appendChatMessage(previous, message));
  }, []);

  // Keep the last scorecard in localStorage too, so an offline reload shows it
  // even before the service worker has cached the API response.
  useEffect(() => {
    if (!match) {
      return;
    }
    try {
      window.localStorage.setItem(
        `${SCORECARD_STORAGE_PREFIX}${matchId}`,
        JSON.stringify(match)
      );
    } catch {
      // Storage may be unavailable; the service worker cache is still used when possible.
    }
  }, [match, matchId]);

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
    setLeaderboardError(null);
    setLeaderboardStatus("loading");
    setChatMessages([]);
    setChatError(null);
    setChatStatus("loading");
    setCommentary([]);
    setCommentaryError(null);
    setCommentaryStatus("loading");
    setLiveBall(null);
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
          setLeaderboardStatus("ready");
          setLeaderboardError(null);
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

        // Replayed balls update the scorecard but never trigger celebrations.
        if (message.replayed !== true) {
          setLiveBall({ ball, seq: ball.seq });
        }
      };

      ws.onclose = () => {
        if (cancelled || socket !== ws) {
          return;
        }
        socket = null;
        scheduleReconnect();
      };
    };

    async function loadLeaderboard(): Promise<void> {
      try {
        const response = await fetch(`/api/matches/${encodeURIComponent(matchId)}/leaderboard`);
        if (!response.ok) {
          throw new Error("Could not load leaderboard");
        }
        const entries = (await response.json()) as LeaderboardEntry[];
        if (cancelled) {
          return;
        }
        setLeaderboard(Array.isArray(entries) ? entries : []);
        setLeaderboardStatus("ready");
        setLeaderboardError(null);
      } catch (caught) {
        if (cancelled) {
          return;
        }
        setLeaderboardError(
          caught instanceof Error ? caught.message : "Could not load leaderboard"
        );
        setLeaderboardStatus("error");
      }
    }

    async function load(): Promise<void> {
      try {
        const matchResponse = await fetch(`/api/matches/${encodeURIComponent(matchId)}`);
        if (!matchResponse.ok) {
          throw new Error(matchResponse.status === 404 ? "Match not found" : "Could not load match");
        }
        const data = (await matchResponse.json()) as MatchState;
        if (cancelled) {
          return;
        }

        const recent = [...(data.recentBalls ?? [])].sort((a, b) => a.seq - b.seq);
        const normalized: MatchState = {
          ...data,
          // Fallback for an older API response without the full loop balls.
          loopBalls:
            data.loopBalls ??
            recent.filter((ball) => ball.loop === data.loop && ball.innings === data.innings)
        };
        lastSeq = normalized.latestSeq ?? (recent.length > 0 ? recent[recent.length - 1].seq : 0);
        setMatch(normalized);
        setBalls([...recent].reverse().slice(0, MAX_BALLS));
        void loadLeaderboard();
        connect();
      } catch (caught) {
        if (cancelled) {
          return;
        }
        const cached = readCachedMatch(matchId);
        if (cached) {
          // Offline reload: show the last saved scorecard and keep trying to reconnect.
          const cachedBalls = cached.loopBalls ?? cached.recentBalls ?? [];
          lastSeq =
            cached.latestSeq ?? (cachedBalls.length > 0 ? cachedBalls[cachedBalls.length - 1].seq : 0);
          setMatch(cached);
          setBalls([...cachedBalls].reverse().slice(0, MAX_BALLS));
          setLeaderboardStatus("error");
          setLeaderboardError("You are offline");
          setStatus("reconnecting");
          connect();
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
    leaderboardStatus,
    leaderboardError,
    chatMessages,
    chatStatus,
    chatError,
    commentary,
    commentaryStatus,
    commentaryError,
    liveBall,
    status,
    error,
    reload,
    addChatMessage
  };
}
