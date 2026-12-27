export interface ChatMessage {
  id: number;
  matchId: string;
  userId: number;
  name: string;
  text: string;
  createdAt: string;
}

type ChatListener = (message: ChatMessage) => void;
const chatListeners = new Set<ChatListener>();

// The WebSocket hub subscribes here; called only after the message is stored.
export function onChatMessage(listener: ChatListener): () => void {
  chatListeners.add(listener);
  return () => {
    chatListeners.delete(listener);
  };
}

export function notifyChatMessage(message: ChatMessage): void {
  for (const listener of chatListeners) {
    try {
      listener(message);
    } catch (error) {
      console.error("Chat listener error:", error instanceof Error ? error.message : error);
    }
  }
}
