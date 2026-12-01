export type PersistState = "local" | "syncing" | "saved" | "failed";

export type TranscriptMessage = {
  messageId: string;
  role: "visitor" | "assistant";
  content: string;
  createdAt: string;
  persist: PersistState;
};

export type ServerMessage = {
  messageId: string;
  role: "visitor" | "assistant";
  content: string;
  createdAt: string;
};

export const TRANSCRIPT_STORAGE_KEY = "occasionfun-enquiry-chat-transcript";

function isTranscriptMessage(value: unknown): value is TranscriptMessage {
  if (!value || typeof value !== "object") return false;
  const message = value as Partial<TranscriptMessage>;
  return (
    typeof message.messageId === "string" &&
    (message.role === "visitor" || message.role === "assistant") &&
    typeof message.content === "string" &&
    typeof message.createdAt === "string" &&
    (message.persist === "local" || message.persist === "syncing" || message.persist === "saved" || message.persist === "failed")
  );
}

const SERVER_TRANSCRIPT: TranscriptMessage[] = [];
let cachedRaw: string | null | undefined;
let cachedTranscript: TranscriptMessage[] = SERVER_TRANSCRIPT;

function parseTranscript(raw: string | null): TranscriptMessage[] {
  if (!raw) return SERVER_TRANSCRIPT;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return SERVER_TRANSCRIPT;
    return parsed.filter(isTranscriptMessage);
  } catch {
    return SERVER_TRANSCRIPT;
  }
}

export function loadTranscript(): TranscriptMessage[] {
  try {
    return parseTranscript(localStorage.getItem(TRANSCRIPT_STORAGE_KEY));
  } catch {
    return SERVER_TRANSCRIPT;
  }
}

/**
 * Browser snapshot for useSyncExternalStore. The server snapshot stays empty so
 * hydration matches, and the client reads storage only after that render.
 */
export function transcriptSnapshot(): TranscriptMessage[] {
  try {
    const raw = localStorage.getItem(TRANSCRIPT_STORAGE_KEY);
    if (raw === cachedRaw) return cachedTranscript;
    cachedRaw = raw;
    cachedTranscript = parseTranscript(raw);
    return cachedTranscript;
  } catch {
    return cachedTranscript;
  }
}

export function transcriptServerSnapshot(): TranscriptMessage[] {
  return SERVER_TRANSCRIPT;
}

export function subscribeTranscript(onStoreChange: () => void): () => void {
  window.addEventListener("storage", onStoreChange);
  return () => window.removeEventListener("storage", onStoreChange);
}

export function persistTranscript(messages: TranscriptMessage[]): void {
  try {
    const raw = JSON.stringify(messages);
    localStorage.setItem(TRANSCRIPT_STORAGE_KEY, raw);
    cachedRaw = raw;
    cachedTranscript = messages;
  } catch {
    // The in-memory transcript remains the copy the visitor can still see and retry.
  }
}

export function clearSavedTranscript(messages: TranscriptMessage[]): TranscriptMessage[] {
  const unsaved = messages.filter((message) => message.persist !== "saved");
  persistTranscript(unsaved);
  return unsaved;
}

export function localVisitorMessage(content: string, messageId: string, createdAt: string): TranscriptMessage {
  return { messageId, role: "visitor", content, createdAt, persist: "local" };
}

export function withPersist(messages: TranscriptMessage[], messageId: string, persist: PersistState): TranscriptMessage[] {
  return messages.map((message) => (message.messageId === messageId ? { ...message, persist } : message));
}

/**
 * Server messages become saved. Visitor messages the server has not confirmed stay in the thread
 * with their current local, syncing or failed state.
 */
export function applyServerMessages(local: readonly TranscriptMessage[], server: readonly ServerMessage[]): TranscriptMessage[] {
  const serverIds = new Set(server.map((message) => message.messageId));
  const confirmed: TranscriptMessage[] = server
    .filter((message) => message.role === "visitor" || message.role === "assistant")
    .map((message) => ({
      messageId: message.messageId,
      role: message.role,
      content: message.content,
      createdAt: message.createdAt,
      persist: "saved",
    }));
  const pending = local.filter((message) => message.role === "visitor" && !serverIds.has(message.messageId));
  return [...confirmed, ...pending];
}
