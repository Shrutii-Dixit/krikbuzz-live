import type { CommentaryEntry } from "./entry";

type CommentaryListener = (entry: CommentaryEntry) => void;
const commentaryListeners = new Set<CommentaryListener>();

// The WebSocket hub subscribes here; called only after the commentary row is stored.
export function onCommentary(listener: CommentaryListener): () => void {
  commentaryListeners.add(listener);
  return () => {
    commentaryListeners.delete(listener);
  };
}

export function notifyCommentary(entry: CommentaryEntry): void {
  for (const listener of commentaryListeners) {
    try {
      listener(entry);
    } catch (error) {
      console.error("Commentary listener error:", error instanceof Error ? error.message : error);
    }
  }
}
