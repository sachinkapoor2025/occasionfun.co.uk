import { readObject, safeErrorName } from "./marketing-input";
import { createSmtpMailer, type Mailer, type SmtpSettings } from "./marketing-mail";
import { readSharedSmtpSettings } from "./smtp-secret";
import { sanitizeHtml } from "./marketing-domain";
import { isEmailAddress, normaliseEmail } from "./marketing-policy";
import { reserveTestSend, TEST_SEND_LIMITS, type RateStore, type TestSendLimits } from "./marketing-rate";
import { createDynamoRateStore } from "./marketing-rate-store";

export type MailHandlerResult = { ok: true } | { ok: false; error: "not_configured" | "rate_limited" | "rejected" };

const SUBJECT = /^[A-Za-z0-9_-]{1,128}$/;
export type MailHandlerDeps = {
  readTransport: () => Promise<SmtpSettings | null>;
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

async function transportFor(deps: MailHandlerDeps): Promise<SmtpSettings | null | "rejected"> {
  try {
    return await deps.readTransport();
  } catch (error) {
    logResult(error);
    return "rejected";
  }
}

export async function handleMarketingMail(event: unknown, deps: MailHandlerDeps): Promise<MailHandlerResult> {
  try {
    const record = readObject(event);
    if (!record) return rejected();
    const action = record.action;
    if ("password" in record) return rejected();
    if (action === "verify") {
      const allowed = ["action", "host", "port", "username"];
      if (!Object.keys(record).every((key) => allowed.includes(key))) return rejected();
      const settings = await transportFor(deps);
      if (settings === "rejected") return rejected();
      if (!settings) return { ok: false, error: "not_configured" };
      await deps.mail.verify(settings);
      return { ok: true };
    }
    if (action === "send-test") {
      const allowed = ["action", "host", "port", "username", "fromName", "fromEmail", "to", "actorSub"];
      if (!Object.keys(record).every((key) => allowed.includes(key))) return rejected();
      if (typeof record.fromName !== "string" || typeof record.fromEmail !== "string") return rejected();
      if (typeof record.to !== "string" || typeof record.actorSub !== "string") return rejected();
      const fromName = record.fromName.trim();
      const fromEmail = normaliseEmail(record.fromEmail);
      const to = normaliseEmail(record.to);
      if (fromName.length < 1 || fromName.length > 80 || /[\r\n"<>]/.test(fromName)) return rejected();
      if (!isEmailAddress(fromEmail) || !isEmailAddress(to) || !SUBJECT.test(record.actorSub)) return rejected();
      const settings = await transportFor(deps);
      if (settings === "rejected") return rejected();
      if (!settings) return { ok: false, error: "not_configured" };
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
      const settings = await transportFor(deps);
      if (settings === "rejected") return rejected();
      if (!settings) return { ok: false, error: "not_configured" };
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

export function productionMailDeps(): MailHandlerDeps | null {
  const rates = process.env.MARKETING_RATE_TABLE_NAME?.trim();
  if (!process.env.SMTP_SECRET_ARN?.trim() || !rates) return null;
  return {
    readTransport: () => readSharedSmtpSettings(),
    rates: createDynamoRateStore(rates),
    mail: createSmtpMailer(),
  };
}
