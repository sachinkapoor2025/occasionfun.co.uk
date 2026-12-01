export function chatbotApiBase(contactEndpoint = process.env.NEXT_PUBLIC_CONTACT_ENDPOINT ?? ""): string {
  const trimmed = contactEndpoint.trim().replace(/\/$/, "");
  if (!trimmed.endsWith("/contact")) return "";
  return trimmed.slice(0, -"/contact".length);
}

export const CHAT_SESSION_KEY = "occasionfun-enquiry-chat";

export type ChatSession = {
  conversationId: string;
  token: string;
};
