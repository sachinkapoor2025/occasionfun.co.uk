import { isEmailAddress, normaliseEmail } from "./marketing-policy";

const HOST =
  /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const SENDER_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const USERNAME = /^[^\s\r\n]{1,200}$/;

export const SMTP_PORTS = [465, 587] as const;
export type SmtpPort = (typeof SMTP_PORTS)[number];

export type SmtpInput = {
  host: string;
  port: SmtpPort;
  username: string;
  /** Null means the request did not supply a replacement password. */
  password: string | null;
};

export function isSenderId(value: string): boolean {
  return SENDER_ID.test(value);
}

export function readObject(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function exactKeys(record: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(record).every((key) => allowed.includes(key));
}

function portValue(value: unknown): SmtpPort | null {
  return value === 465 || value === 587 ? value : null;
}

function passwordValue(value: unknown): string | null | "invalid" {
  if (value === undefined || value === "") return null;
  if (typeof value !== "string" || value !== value.trim()) return "invalid";
  if (value.length < 8 || value.length > 200 || /[\r\n]/.test(value) || value.trim().length === 0) {
    return "invalid";
  }
  return value;
}

export function readSmtpInput(record: Record<string, unknown>): SmtpInput | null {
  const keys = Object.keys(record);
  if (!["host", "port", "username"].every((key) => keys.includes(key))) return null;
  if (!keys.every((key) => ["host", "port", "username", "password"].includes(key))) return null;
  if (typeof record.host !== "string" || typeof record.username !== "string") return null;
  const host = record.host.trim().toLowerCase();
  const username = record.username.trim();
  const port = portValue(record.port);
  const password = passwordValue(record.password);
  if (!HOST.test(host) || !USERNAME.test(username) || !port || password === "invalid") return null;
  return { host, port, username, password };
}

export function readSenderInput(
  record: Record<string, unknown>,
): { fromName: string; fromEmail: string } | "remove" | null {
  if (record.remove === true) {
    return exactKeys(record, ["remove"]) ? "remove" : null;
  }
  if (!exactKeys(record, ["fromName", "fromEmail"])) return null;
  if (typeof record.fromName !== "string" || typeof record.fromEmail !== "string") return null;
  const fromName = record.fromName.trim();
  const fromEmail = normaliseEmail(record.fromEmail);
  if (fromName.length < 1 || fromName.length > 80 || /[\r\n"<>]/.test(fromName)) return null;
  if (!isEmailAddress(fromEmail)) return null;
  return { fromName, fromEmail };
}

export function readAllowlistInput(record: Record<string, unknown>): string[] | null {
  if (!exactKeys(record, ["emails"]) || !Array.isArray(record.emails)) return null;
  if (record.emails.length > 50) return null;
  const emails: string[] = [];
  for (const entry of record.emails) {
    if (typeof entry !== "string" || !isEmailAddress(entry)) return null;
    const email = normaliseEmail(entry);
    if (!emails.includes(email)) emails.push(email);
  }
  return emails;
}

export function readTestEmailInput(
  record: Record<string, unknown>,
): { to: string; senderId: string } | null {
  if (!exactKeys(record, ["to", "senderId"])) return null;
  if (typeof record.to !== "string" || typeof record.senderId !== "string") return null;
  const to = normaliseEmail(record.to);
  if (!isEmailAddress(to) || !isSenderId(record.senderId)) return null;
  return { to, senderId: record.senderId.toLowerCase() };
}

export function safeErrorName(error: unknown): string {
  const name = error instanceof Error ? error.name : "";
  return /^[A-Za-z][A-Za-z0-9_]{0,40}$/.test(name) ? name : "Error";
}
