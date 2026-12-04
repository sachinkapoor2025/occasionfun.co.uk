import { CHAT_SESSION_KEY, type ChatSession } from "./endpoint";

export const SESSION_EVENT = "occasionfun-chat-session";

let storageBroken = false;
let cachedSessionRaw: string | null | undefined;
let cachedSession: ChatSession | null = null;

export function readSession(): ChatSession | null {
  try {
    const raw = localStorage.getItem(CHAT_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ChatSession>;
    if (typeof parsed.conversationId !== "string" || typeof parsed.token !== "string") return null;
    if (!parsed.conversationId || !parsed.token) return null;
    return { conversationId: parsed.conversationId, token: parsed.token };
  } catch {
    return null;
  }
}

export function writeSession(session: ChatSession | null) {
  const raw = session ? JSON.stringify({ conversationId: session.conversationId, token: session.token }) : null;
  try {
    if (raw === null) localStorage.removeItem(CHAT_SESSION_KEY);
    else localStorage.setItem(CHAT_SESSION_KEY, raw);
    storageBroken = false;
  } catch {
    storageBroken = true;
  }
  cachedSessionRaw = raw;
  cachedSession = session;
  if (typeof window !== "undefined") window.dispatchEvent(new Event(SESSION_EVENT));
}

export function sessionSnapshot(): ChatSession | null {
  if (storageBroken) return cachedSession;
  try {
    const raw = localStorage.getItem(CHAT_SESSION_KEY);
    if (raw === cachedSessionRaw) return cachedSession;
    cachedSessionRaw = raw;
    cachedSession = readSession();
    return cachedSession;
  } catch {
    storageBroken = true;
    return cachedSession;
  }
}

export function subscribeToSession(onStoreChange: () => void) {
  window.addEventListener(SESSION_EVENT, onStoreChange);
  window.addEventListener("storage", onStoreChange);
  return () => {
    window.removeEventListener(SESSION_EVENT, onStoreChange);
    window.removeEventListener("storage", onStoreChange);
  };
}

export function resetSessionCache() {
  storageBroken = false;
  cachedSessionRaw = undefined;
  cachedSession = null;
}
