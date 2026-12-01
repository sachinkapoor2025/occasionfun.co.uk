import { company } from "@/config/company";
import type { ChatRecord } from "./types";

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function cleanHeader(value: string): string {
  return value.replace(/[\r\n]/g, " ").trim();
}

export function closureLabel(reason: ChatRecord["closureReason"]): string {
  if (reason === "MANUAL") return "Visitor ended the chat";
  if (reason === "INACTIVITY") return "Five minutes without a new visitor message";
  return "Not recorded";
}

export function transcriptSubject(prefix: string | undefined): string {
  const subject = "OccasionFun chatbot enquiry";
  const trimmed = cleanHeader(prefix ?? "");
  return trimmed ? `${trimmed} ${subject}` : subject;
}

export function transcriptText(record: ChatRecord): string {
  const details = record.messages
    .filter((message) => message.role === "visitor")
    .map((message) => message.content)
    .join(" ");
  const lines = [
    "OccasionFun chatbot enquiry",
    "",
    `Conversation ID: ${record.conversationId}`,
    `Name: ${record.name}`,
    `Email: ${record.email}`,
    `Phone: ${record.phone}`,
    `Company: ${record.companyName ?? "—"}`,
    `Started: ${record.createdAt}`,
    `Completed: ${record.closedAt ?? "—"}`,
    `Closure: ${closureLabel(record.closureReason)}`,
    "",
    "Details shared by the visitor:",
    details || "—",
    "",
    "Transcript:",
    ...record.messages.map((message) => {
      const who = message.role === "visitor" ? "Visitor" : "Chatbot";
      return `[${message.createdAt}] ${who}: ${message.content}`;
    }),
    "",
    `${company.legalName}. This transcript is for the enquiry team.`,
  ];
  return lines.join("\n");
}

export function transcriptHtml(record: ChatRecord): string {
  const rows = record.messages
    .map((message) => {
      const who = message.role === "visitor" ? "Visitor" : "Chatbot";
      return `<p><strong>${who}</strong> <span>${escapeHtml(message.createdAt)}</span><br>${escapeHtml(message.content)}</p>`;
    })
    .join("");
  return [
    "<!DOCTYPE html><html><body style=\"font-family:Georgia,serif;color:#0b1f33\">",
    "<h1>OccasionFun chatbot enquiry</h1>",
    `<p>Conversation ID: ${escapeHtml(record.conversationId)}<br>`,
    `Name: ${escapeHtml(record.name)}<br>`,
    `Email: ${escapeHtml(record.email)}<br>`,
    `Phone: ${escapeHtml(record.phone)}<br>`,
    `Company: ${escapeHtml(record.companyName ?? "—")}<br>`,
    `Started: ${escapeHtml(record.createdAt)}<br>`,
    `Completed: ${escapeHtml(record.closedAt ?? "—")}<br>`,
    `Closure: ${escapeHtml(closureLabel(record.closureReason))}</p>`,
    `<h2>Details shared by the visitor</h2><p>${escapeHtml(
      record.messages
        .filter((message) => message.role === "visitor")
        .map((message) => message.content)
        .join(" ") || "—",
    )}</p>`,
    `<h2>Transcript</h2>${rows}`,
    "</body></html>",
  ].join("");
}

export function safeReplyTo(email: string): string | undefined {
  if (/[\r\n]/.test(email)) return undefined;
  return email;
}
