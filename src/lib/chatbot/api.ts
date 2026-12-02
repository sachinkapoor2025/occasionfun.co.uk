import type { EnquiryInterpretation } from "./enquiry";
import type { ChatSession } from "./endpoint";
import type { ServerMessage } from "./local-transcript";

export type PublicConversation = {
  status: "ACTIVE" | "COMPLETED";
  messages: ServerMessage[];
};

export type ChatFailure =
  | "network"
  | "unavailable"
  | "closed"
  | "invalid_token"
  | "transcript_limit"
  | "rejected"
  | "rate_limited";

export type ChatResult =
  | { ok: true; conversation: PublicConversation; token?: string; conversationId?: string }
  | { ok: false; error: ChatFailure; conversation?: PublicConversation };

type VisitorBody = {
  name: string;
  email: string;
  phone: string;
  companyName: string;
};

function isMessage(value: unknown): value is ServerMessage {
  if (!value || typeof value !== "object") return false;
  const message = value as Partial<ServerMessage>;
  return (
    typeof message.messageId === "string" &&
    (message.role === "visitor" || message.role === "assistant") &&
    typeof message.content === "string" &&
    typeof message.createdAt === "string"
  );
}

function readConversation(value: unknown): PublicConversation | null {
  if (!value || typeof value !== "object") return null;
  const record = value as { status?: unknown; messages?: unknown };
  if (record.status !== "ACTIVE" && record.status !== "COMPLETED") return null;
  if (!Array.isArray(record.messages) || !record.messages.every(isMessage)) return null;
  return { status: record.status, messages: record.messages };
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  try {
    const body = (await response.json()) as unknown;
    return body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function failureFor(status: number, error: unknown): ChatFailure {
  if (status === 404) return "invalid_token";
  if (status === 409 && error === "closed") return "closed";
  if (status === 409 && error === "limit_reached") return "transcript_limit";
  if (status === 413 || error === "transcript_too_large") return "transcript_limit";
  if (status === 429) return "rate_limited";
  if (status === 400 || status === 415) return "rejected";
  if (status >= 500) return "unavailable";
  return "unavailable";
}

async function interpret(response: Response): Promise<ChatResult> {
  const body = await readJson(response);
  const conversation = readConversation(body.conversation);
  if (response.ok && conversation) {
    return {
      ok: true,
      conversation,
      token: typeof body.token === "string" ? body.token : undefined,
      conversationId: conversationIdOf(body.conversation),
    };
  }
  return {
    ok: false,
    error: failureFor(response.status, body.error),
    ...(conversation ? { conversation } : {}),
  };
}

function conversationIdOf(value: unknown): string | undefined {
  if (!value || typeof value !== "object" || !("conversationId" in value)) return undefined;
  const id = (value as { conversationId?: unknown }).conversationId;
  return typeof id === "string" ? id : undefined;
}

async function request(url: string, init: RequestInit): Promise<ChatResult> {
  try {
    return await interpret(await fetch(url, { ...init, credentials: "omit" }));
  } catch {
    return { ok: false, error: "network" };
  }
}

export function startConversation(base: string, visitor: VisitorBody): Promise<ChatResult> {
  return request(`${base}/chat/start`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(visitor),
  });
}

export function sendChatMessage(
  base: string,
  session: ChatSession,
  message: string,
  clientMessageId: string,
): Promise<ChatResult> {
  return request(`${base}/chat/message`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      conversationId: session.conversationId,
      token: session.token,
      message,
      clientMessageId,
    }),
  });
}

export function checkpointConversation(base: string, session: ChatSession): Promise<ChatResult> {
  return request(`${base}/chat/checkpoint`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ conversationId: session.conversationId, token: session.token }),
  });
}

export type EnquirySubmission = {
  selectedServices: string[];
  requirementDescription: string;
  customRequirement: string;
  followUps: Array<{ serviceSlug: string | null; question: string; answer: string }>;
};

export function completeConversation(
  base: string,
  session: ChatSession,
  enquiry?: EnquirySubmission,
): Promise<ChatResult> {
  return request(`${base}/chat/complete`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      conversationId: session.conversationId,
      token: session.token,
      ...(enquiry ? { enquiry } : {}),
    }),
  });
}

export async function interpretChatRequirement(
  base: string,
  session: ChatSession,
  description: string,
): Promise<{ ok: true; interpretation: EnquiryInterpretation } | { ok: false; error: ChatFailure }> {
  try {
    const response = await fetch(`${base}/chat/interpret`, {
      method: "POST",
      credentials: "omit",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        conversationId: session.conversationId,
        token: session.token,
        description,
      }),
    });
    const body = await readJson(response);
    if (!response.ok || !isInterpretation(body.interpretation)) {
      return { ok: false, error: failureFor(response.status, body.error) };
    }
    return { ok: true, interpretation: body.interpretation };
  } catch {
    return { ok: false, error: "network" };
  }
}

function isInterpretation(value: unknown): value is EnquiryInterpretation {
  if (!value || typeof value !== "object") return false;
  const record = value as Partial<EnquiryInterpretation>;
  return record.outcome === "matched" || record.outcome === "ambiguous" || record.outcome === "custom";
}

export function readChatStatus(base: string, session: ChatSession): Promise<ChatResult> {
  const url = new URL(`${base}/chat/status`);
  url.searchParams.set("conversationId", session.conversationId);
  return request(url.toString(), {
    method: "GET",
    headers: { authorization: `Bearer ${session.token}` },
  });
}

export function failureCopy(error: ChatFailure): string {
  if (error === "network") return "The message could not be sent. Check your connection and try again.";
  if (error === "unavailable") return "Enquiry chat is unavailable right now. Your message is still here.";
  if (error === "closed") return "Your message is still here and was not saved.";
  if (error === "invalid_token") return "This conversation could not be confirmed. Your message is still here.";
  if (error === "transcript_limit") return "This conversation can't accept more text. Your message is still here.";
  if (error === "rate_limited") return "Please wait a moment, then try again. Your message is still here.";
  return "That message could not be accepted. It is still here so you can try again.";
}
