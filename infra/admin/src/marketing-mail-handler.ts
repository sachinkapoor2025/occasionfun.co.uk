import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand } from "@aws-sdk/lib-dynamodb";
import { readObject, safeErrorName, type SmtpPort } from "./marketing-input";
import { createSmtpMailer, type Mailer, type SmtpSettings } from "./marketing-mail";
import { sanitizeHtml } from "./marketing-domain";
import { isEmailAddress, normaliseEmail } from "./marketing-policy";
import { reserveTestSend, TEST_SEND_LIMITS, type RateStore, type TestSendLimits } from "./marketing-rate";
import { createDynamoRateStore } from "./marketing-rate-store";

export type MailHandlerResult = { ok: true } | { ok: false; error: "not_configured" | "rate_limited" | "rejected" };

const SUBJECT = /^[A-Za-z0-9_-]{1,128}$/;
const HOST =
  /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

export type MailHandlerDeps = {
  readPassword: () => Promise<string | null>;
  rates: RateStore;
  mail: Mailer;
  now?: () => number;
  limits?: TestSendLimits;
};

function rejected(): MailHandlerResult {
  return { ok: false, error: "rejected" };
}

function logResult(error: unknown): void {
  console.info(JSON.stringify({ component: "marketing-mail", error: safeErrorName(error) }));
}

function portOf(value: unknown): SmtpPort | null {
  return value === 465 || value === 587 ? value : null;
}

async function passwordFor(record: Record<string, unknown>, deps: MailHandlerDeps): Promise<string | null | "rejected"> {
  if (!("password" in record)) return deps.readPassword();
  if (typeof record.password !== "string" || record.password.length < 8 || record.password !== record.password.trim()) {
    return "rejected";
  }
  return record.password;
}

function settingsFrom(record: Record<string, unknown>, password: string): SmtpSettings | null {
  const port = portOf(record.port);
  if (typeof record.host !== "string" || typeof record.username !== "string" || !port) return null;
  const host = record.host.trim().toLowerCase();
  const username = record.username.trim();
  if (!HOST.test(host) || username.length < 1 || username.length > 200 || /[\s\r\n]/.test(username)) return null;
  return { host, port, username, password };
}

export async function handleMarketingMail(event: unknown, deps: MailHandlerDeps): Promise<MailHandlerResult> {
  try {
    const record = readObject(event);
    if (!record) return rejected();
    const action = record.action;
    if (action === "verify") {
      const allowed = ["action", "host", "port", "username", "password"];
      if (!Object.keys(record).every((key) => allowed.includes(key))) return rejected();
      const password = await passwordFor(record, deps);
      if (password === "rejected") return rejected();
      if (!password) return { ok: false, error: "not_configured" };
      const settings = settingsFrom(record, password);
      if (!settings) return rejected();
      await deps.mail.verify(settings);
      return { ok: true };
    }
    if (action === "send-test") {
      const allowed = ["action", "host", "port", "username", "fromName", "fromEmail", "to", "actorSub"];
      if (!Object.keys(record).every((key) => allowed.includes(key))) return rejected();
      if ("password" in record) return rejected();
      if (typeof record.fromName !== "string" || typeof record.fromEmail !== "string") return rejected();
      if (typeof record.to !== "string" || typeof record.actorSub !== "string") return rejected();
      const fromName = record.fromName.trim();
      const fromEmail = normaliseEmail(record.fromEmail);
      const to = normaliseEmail(record.to);
      if (fromName.length < 1 || fromName.length > 80 || /[\r\n"<>]/.test(fromName)) return rejected();
      if (!isEmailAddress(fromEmail) || !isEmailAddress(to) || !SUBJECT.test(record.actorSub)) return rejected();
      const password = await deps.readPassword();
      if (!password) return { ok: false, error: "not_configured" };
      const settings = settingsFrom(record, password);
      if (!settings) return rejected();
      const decision = await reserveTestSend(
        deps.rates,
        { actor: record.actorSub, recipient: to, nowMs: (deps.now ?? Date.now)() },
        deps.limits ?? TEST_SEND_LIMITS,
      );
      if (decision === "limited") return { ok: false, error: "rate_limited" };
      await deps.mail.send(settings, {
        from: `"${fromName}" <${fromEmail}>`,
        to,
        subject: "[DEMO] OccasionFun marketing test",
        text: "This is a test message from OccasionFun marketing settings. It is not a campaign.",
      });
      return { ok: true };
    }
    if (action === "send-campaign-test") {
      const allowed = ["action", "host", "port", "username", "fromName", "fromEmail", "to", "actorSub", "subject", "html", "text"];
      if (!Object.keys(record).every((key) => allowed.includes(key))) return rejected();
      if ("password" in record) return rejected();
      if (typeof record.fromName !== "string" || typeof record.fromEmail !== "string" || typeof record.to !== "string") return rejected();
      if (typeof record.actorSub !== "string" || typeof record.subject !== "string") return rejected();
      if (typeof record.html !== "string" || typeof record.text !== "string") return rejected();
      const fromName = record.fromName.trim();
      const fromEmail = normaliseEmail(record.fromEmail);
      const to = normaliseEmail(record.to);
      const subject = record.subject.trim();
      if (fromName.length < 1 || fromName.length > 80 || /[\r\n"<>]/.test(fromName)) return rejected();
      if (!isEmailAddress(fromEmail) || !isEmailAddress(to) || !SUBJECT.test(record.actorSub)) return rejected();
      if (subject.length < 1 || subject.length > 200 || /[\r\n]/.test(subject)) return rejected();
      if (record.html.length > 100_000 || record.text.length > 20_000) return rejected();
      const password = await deps.readPassword();
      if (!password) return { ok: false, error: "not_configured" };
      const settings = settingsFrom(record, password);
      if (!settings) return rejected();
      const decision = await reserveTestSend(
        deps.rates,
        { actor: record.actorSub, recipient: to, nowMs: (deps.now ?? Date.now)() },
        deps.limits ?? TEST_SEND_LIMITS,
      );
      if (decision === "limited") return { ok: false, error: "rate_limited" };
      const markedSubject = subject.startsWith("[TEST] ") ? subject : `[TEST] ${subject}`;
      const markedText = record.text.startsWith("This is a test.")
        ? record.text
        : `This is a test message. It does not start the campaign.\n\n${record.text}`;
      if (markedSubject.length > 207) return rejected();
      await deps.mail.send(settings, {
        from: `"${fromName}" <${fromEmail}>`,
        to,
        replyTo: fromEmail,
        subject: markedSubject,
        html: sanitizeHtml(record.html),
        text: markedText,
      });
      return { ok: true };
    }
    return rejected();
  } catch (error) {
    logResult(error);
    return rejected();
  }
}

export async function readCredentialPassword(tableName: string): Promise<string | null> {
  const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient({}));
  try {
    const result = await dynamo.send(
      new GetCommand({ TableName: tableName, Key: { pk: "CREDENTIAL", sk: "CURRENT" } }),
    );
    const password = result.Item?.password;
    return typeof password === "string" && password.length >= 8 ? password : null;
  } catch (error) {
    logResult(error);
    return null;
  }
}

export function productionMailDeps(): MailHandlerDeps | null {
  const credentials = process.env.MARKETING_CREDENTIAL_TABLE_NAME?.trim();
  const rates = process.env.MARKETING_RATE_TABLE_NAME?.trim();
  if (!credentials || !rates) return null;
  return {
    readPassword: () => readCredentialPassword(credentials),
    rates: createDynamoRateStore(rates),
    mail: createSmtpMailer(),
  };
}
