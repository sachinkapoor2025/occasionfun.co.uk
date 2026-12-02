import type { ChatRecord } from "./types";

const LONDON_TIME = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  day: "numeric",
  month: "long",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZoneName: "short",
});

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

function present(value: string | null | undefined): string {
  const trimmed = value?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : "Not provided";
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

/** Readable Europe/London time, with the stored UTC timestamp kept beside it. */
export function displayTimestamp(value: string | null | undefined): string {
  if (!value) return "Not recorded";
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) return value;
  return `${LONDON_TIME.format(new Date(parsed))} (${value})`;
}

export function conversationDuration(record: Pick<ChatRecord, "createdAt" | "closedAt">): string {
  if (!record.closedAt) return "Not recorded";
  const start = Date.parse(record.createdAt);
  const end = Date.parse(record.closedAt);
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return "Not recorded";
  const totalSeconds = Math.round((end - start) / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const parts: string[] = [];
  if (hours > 0) parts.push(`${hours} ${hours === 1 ? "hour" : "hours"}`);
  if (minutes > 0 || hours > 0) parts.push(`${minutes} ${minutes === 1 ? "minute" : "minutes"}`);
  parts.push(`${seconds} ${seconds === 1 ? "second" : "seconds"}`);
  return parts.join(" ");
}

function enquiryLines(record: ChatRecord): string[] {
  const enquiry = record.enquiry;
  if (!enquiry) return ["Not provided"];
  const services =
    enquiry.selectedServices.length > 0
      ? enquiry.selectedServices.map((service) => `${service.title} (${service.slug})`).join("; ")
      : "Not provided";
  const followUps =
    enquiry.followUps.length > 0
      ? enquiry.followUps.map((item) => `${item.question} ${item.answer.trim() || "Not provided"}`).join(" | ")
      : "Not provided";
  return [
    `Services: ${services}`,
    `Custom requirement: ${present(enquiry.customRequirement)}`,
    `Description: ${present(enquiry.requirementDescription)}`,
    `Follow-up answers: ${followUps}`,
    `Submitted: ${displayTimestamp(enquiry.submittedAt)}`,
  ];
}

function visitorRequirements(record: ChatRecord): string[] {
  return record.messages.filter((message) => message.role === "visitor").map((message) => message.content);
}

function speaker(role: ChatRecord["messages"][number]["role"]): string {
  return role === "visitor" ? "Visitor" : "Chatbot";
}

export function transcriptText(record: ChatRecord): string {
  const requirements = visitorRequirements(record);
  const lines = [
    "OccasionFun chatbot enquiry",
    "",
    "A visitor has completed a conversation on OccasionFun.",
    "",
    "Visitor",
    `Name: ${present(record.name)}`,
    `Email: ${present(record.email)}`,
    `Phone: ${present(record.phone)}`,
    `Company: ${present(record.companyName)}`,
    `Conversation ID: ${record.conversationId}`,
    "",
    "Conversation",
    `Started: ${displayTimestamp(record.createdAt)}`,
    `Completed: ${displayTimestamp(record.closedAt)}`,
    `Duration: ${conversationDuration(record)}`,
    `Closure: ${closureLabel(record.closureReason)}`,
    "",
    "Structured enquiry",
    ...enquiryLines(record),
    "",
    "Visitor requirements",
    ...(requirements.length > 0 ? requirements.map((content) => content) : ["Not provided"]),
    "",
    "Transcript",
    ...record.messages.map((message) => {
      return `[${displayTimestamp(message.createdAt)}] ${speaker(message.role)}: ${message.content}`;
    }),
    "",
    "OccasionFun Ltd.",
    "This transcript is for the enquiry team.",
  ];
  return lines.join("\n");
}

function mailtoHref(email: string): string | null {
  if (!/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(email)) return null;
  return `mailto:${email}`;
}

function telHref(phone: string): string | null {
  const compact = phone.replace(/[^\d+]/g, "");
  if (!/^\+?[1-9]\d{6,14}$/.test(compact)) return null;
  return `tel:${compact}`;
}

function linkedValue(value: string, href: string | null): string {
  const safe = escapeHtml(value);
  if (!href) return safe;
  return `<a href="${escapeHtml(href)}" style="color:#0b4f8a;text-decoration:underline">${safe}</a>`;
}

function infoRow(label: string, value: string, href: string | null = null): string {
  return [
    `<tr>`,
    `<td style="padding:8px 12px;border-bottom:1px solid #e6ebf2;width:38%;font-size:14px;line-height:20px;color:#526070;vertical-align:top">${escapeHtml(label)}</td>`,
    `<td style="padding:8px 12px;border-bottom:1px solid #e6ebf2;font-size:14px;line-height:20px;color:#0b1f33;vertical-align:top">${linkedValue(value, href)}</td>`,
    `</tr>`,
  ].join("");
}

function messageBlock(message: ChatRecord["messages"][number]): string {
  const visitor = message.role === "visitor";
  const background = visitor ? "#e7f2fb" : "#f6f3ec";
  const label = visitor ? "Visitor" : "Chatbot";
  return [
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 12px;border-collapse:separate">`,
    `<tr><td style="padding:12px 14px;background:${background};border-radius:8px">`,
    `<p style="margin:0 0 4px;font-size:13px;line-height:18px;font-weight:700;color:#0b1f33">${label}</p>`,
    `<p style="margin:0 0 8px;font-size:12px;line-height:18px;color:#526070">${escapeHtml(displayTimestamp(message.createdAt))}</p>`,
    `<p style="margin:0;font-size:15px;line-height:22px;color:#0b1f33;white-space:pre-wrap;word-break:break-word">${escapeHtml(message.content)}</p>`,
    `</td></tr></table>`,
  ].join("");
}

export function transcriptHtml(record: ChatRecord): string {
  const email = present(record.email);
  const phone = present(record.phone);
  const requirements = visitorRequirements(record);
  const requirementHtml =
    requirements.length > 0
      ? requirements
          .map(
            (content) =>
              `<p style="margin:0 0 10px;font-size:15px;line-height:22px;color:#0b1f33;white-space:pre-wrap;word-break:break-word">${escapeHtml(content)}</p>`,
          )
          .join("")
      : `<p style="margin:0;font-size:15px;line-height:22px;color:#0b1f33">Not provided</p>`;
  const transcript =
    record.messages.length > 0
      ? record.messages.map(messageBlock).join("")
      : `<p style="margin:0;font-size:15px;line-height:22px;color:#0b1f33">Not provided</p>`;

  return [
    `<!DOCTYPE html>`,
    `<html lang="en-GB">`,
    `<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Chatbot Enquiry Received</title></head>`,
    `<body style="margin:0;padding:0;background:#f4f7fb">`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f7fb;margin:0;padding:0">`,
    `<tr><td align="center" style="padding:24px 12px">`,
    `<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#ffffff;border:1px solid #d9e2ec">`,
    `<tr><td style="padding:24px 28px;background:#0b1f33;color:#ffffff">`,
    `<p style="margin:0 0 8px;font-family:Georgia,serif;font-size:22px;line-height:28px;color:#ffffff">OccasionFun</p>`,
    `<h1 style="margin:0 0 8px;font-family:Georgia,serif;font-size:24px;line-height:30px;font-weight:700;color:#ffffff">Chatbot Enquiry Received</h1>`,
    `<p style="margin:0;font-family:Arial,sans-serif;font-size:14px;line-height:20px;color:#d5deea">A visitor has completed a conversation on OccasionFun.</p>`,
    `</td></tr>`,
    `<tr><td style="padding:24px 28px 8px;font-family:Arial,sans-serif">`,
    `<h2 style="margin:0 0 12px;font-size:18px;line-height:24px;color:#0b1f33">Visitor information</h2>`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e6ebf2;border-bottom:0">`,
    infoRow("Name", present(record.name)),
    infoRow("Email", email, email === "Not provided" ? null : mailtoHref(record.email.trim())),
    infoRow("Phone", phone, phone === "Not provided" ? null : telHref(record.phone.trim())),
    infoRow("Company", present(record.companyName)),
    infoRow("Conversation ID", record.conversationId),
    `</table>`,
    `</td></tr>`,
    `<tr><td style="padding:16px 28px 8px;font-family:Arial,sans-serif">`,
    `<h2 style="margin:0 0 12px;font-size:18px;line-height:24px;color:#0b1f33">Conversation summary</h2>`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e6ebf2;border-bottom:0">`,
    infoRow("Started", displayTimestamp(record.createdAt)),
    infoRow("Completed", displayTimestamp(record.closedAt)),
    infoRow("Duration", conversationDuration(record)),
    infoRow("Closure reason", closureLabel(record.closureReason)),
    `</table>`,
    `</td></tr>`,
    `<tr><td style="padding:16px 28px 8px;font-family:Arial,sans-serif">`,
    `<h2 style="margin:0 0 12px;font-size:18px;line-height:24px;color:#0b1f33">Structured enquiry</h2>`,
    `<div style="padding:14px 16px;background:#f7f9fc;border:1px solid #e6ebf2;margin:0 0 16px">${enquiryLines(record)
      .map((line) => `<p style="margin:0 0 8px;font-size:15px;line-height:22px;color:#0b1f33">${escapeHtml(line)}</p>`)
      .join("")}</div>`,
    `<h2 style="margin:0 0 12px;font-size:18px;line-height:24px;color:#0b1f33">Visitor requirements</h2>`,
    `<div style="padding:14px 16px;background:#fff7e8;border:1px solid #f0d7a2">${requirementHtml}</div>`,
    `</td></tr>`,
    `<tr><td style="padding:16px 28px 8px;font-family:Arial,sans-serif">`,
    `<h2 style="margin:0 0 12px;font-size:18px;line-height:24px;color:#0b1f33">Conversation transcript</h2>`,
    transcript,
    `</td></tr>`,
    `<tr><td style="padding:8px 28px 24px;font-family:Arial,sans-serif">`,
    `<p style="margin:0;font-size:13px;line-height:20px;color:#526070">OccasionFun Ltd.</p>`,
    `<p style="margin:4px 0 0;font-size:13px;line-height:20px;color:#526070">This transcript is for the enquiry team.</p>`,
    `</td></tr>`,
    `</table>`,
    `</td></tr></table>`,
    `</body></html>`,
  ].join("");
}

export function safeReplyTo(email: string): string | undefined {
  if (/[\r\n]/.test(email)) return undefined;
  return email;
}
