import { randomUUID } from "node:crypto";
import { jsonResult, logEvent, type HttpResult } from "./http";
import { createDynamoCredentialWriter, type CredentialWriter } from "./marketing-credential";
import { createLambdaMailGateway, type MailGateway, type MailOutcome } from "./marketing-gateway";
import {
  isSenderId,
  readAllowlistInput,
  readObject,
  readSenderInput,
  readSmtpInput,
  readTestEmailInput,
  safeErrorName,
} from "./marketing-input";
import { campaignSending } from "./marketing-policy";
import {
  createDynamoMarketingStore,
  publicSettings,
  type AuditEntry,
  type MarketingStore,
  type Sender,
  type StoredSettings,
} from "./marketing-store";

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

export type MarketingEvent = {
  body?: string;
  isBase64Encoded?: boolean;
  pathParameters?: Record<string, string | undefined>;
  requestContext?: {
    authorizer?: { lambda?: { sub?: unknown } };
  };
};

export class MarketingUnavailable extends Error {
  constructor() {
    super("marketing_unavailable");
    this.name = "MarketingUnavailable";
  }
}

export type MarketingDeps = {
  store: MarketingStore;
  credentials: CredentialWriter;
  mail: MailGateway;
  now?: () => Date;
  newId?: () => string;
};

const SUBJECT = /^[A-Za-z0-9_-]{1,128}$/;
const MAX_BODY = 16_384;
const MAX_SENDERS = 20;

type MarketingAction =
  | "settings-get"
  | "settings-post"
  | "connection-test"
  | "test-email"
  | "sender-create"
  | "sender-post"
  | "allowlist-post";

export function matchMarketing(key: string): MarketingAction | null {
  if (key === "GET /marketing/settings") return "settings-get";
  if (key === "POST /marketing/settings") return "settings-post";
  if (key === "POST /marketing/settings/test-connection") return "connection-test";
  if (key === "POST /marketing/settings/test-email") return "test-email";
  if (key === "POST /marketing/senders") return "sender-create";
  if (key === "POST /marketing/senders/{senderId}") return "sender-post";
  if (/^POST \/marketing\/senders\/[^/]+$/.test(key)) return "sender-post";
  if (key === "POST /marketing/allowlist") return "allowlist-post";
  return null;
}

export function marketingDeps(given?: MarketingDeps): MarketingDeps {
  if (given) return given;
  const table = process.env.MARKETING_TABLE_NAME?.trim();
  const credentials = process.env.MARKETING_CREDENTIAL_TABLE_NAME?.trim();
  const mailFunction = process.env.MARKETING_MAIL_FUNCTION_NAME?.trim();
  if (!table || !credentials || !mailFunction) throw new MarketingUnavailable();
  return {
    store: createDynamoMarketingStore(table),
    credentials: createDynamoCredentialWriter(credentials),
    mail: createLambdaMailGateway(mailFunction),
  };
}

function actor(event: MarketingEvent): string {
  const sub = event.requestContext?.authorizer?.lambda?.sub;
  return typeof sub === "string" && SUBJECT.test(sub) ? sub : "unknown";
}

function senderId(event: MarketingEvent, key: string): string {
  const parameter = event.pathParameters?.senderId;
  if (typeof parameter === "string" && parameter.length > 0) return parameter.toLowerCase();
  const match = /^POST \/marketing\/senders\/([^/]+)$/.exec(key);
  return match?.[1]?.toLowerCase() ?? "";
}

function readBody(event: MarketingEvent): Record<string, unknown> | "invalid" | "too_large" {
  if (event.isBase64Encoded || !event.body) return "invalid";
  if (event.body.length > MAX_BODY) return "too_large";
  try {
    return readObject(JSON.parse(event.body)) ?? "invalid";
  } catch {
    return "invalid";
  }
}

function safeResult(statusCode: number, body: Json, requestId: string, secrets: string[]): HttpResult {
  const encoded = JSON.stringify(body);
  if (secrets.some((secret) => secret.length >= 8 && encoded.includes(secret))) {
    logEvent({ requestId, route: "marketing", status: 500, error: "secret_in_response" });
    return jsonResult(500, { ok: false, error: "unavailable", requestId });
  }
  return jsonResult(statusCode, body);
}

async function overview(store: MarketingStore, requestId: string, secrets: string[]): Promise<HttpResult> {
  const [settings, senders, emails, audit] = await Promise.all([
    store.getSettings(),
    store.listSenders(),
    store.getAllowlist(),
    store.listAudit(),
  ]);
  return safeResult(
    200,
    {
      ok: true,
      settings: publicSettings(settings),
      senders: senders.map(publicSender),
      allowlist: { emails, campaignSending: campaignSending(emails) },
      audit: audit.map(publicAudit),
      requestId,
    },
    requestId,
    secrets,
  );
}

function publicSender(sender: Sender): Json {
  return {
    id: sender.id,
    fromName: sender.fromName,
    fromEmail: sender.fromEmail,
    smtpTestStatus: sender.smtpTestStatus,
    smtpAcceptedAt: sender.smtpAcceptedAt,
    updatedAt: sender.updatedAt,
  };
}

function publicAudit(entry: AuditEntry): Json {
  return {
    at: entry.at,
    action: entry.action,
    outcome: entry.outcome,
    actorSub: entry.actorSub,
    ...(entry.target ? { target: entry.target } : {}),
  };
}

function mailFailure(outcome: MailOutcome, requestId: string): HttpResult | null {
  if (outcome === "ok") return null;
  if (outcome === "not_configured") return jsonResult(400, { ok: false, error: "smtp_unconfigured", requestId });
  if (outcome === "rate_limited") return jsonResult(429, { ok: false, error: "rate_limited", requestId });
  return jsonResult(502, { ok: false, error: "smtp_failed", requestId });
}

export async function marketingApi(
  event: MarketingEvent,
  key: string,
  deps: MarketingDeps,
  requestId: string,
): Promise<HttpResult> {
  const action = matchMarketing(key);
  if (!action) return jsonResult(404, { ok: false, error: "not_found", requestId });
  const now = (deps.now ?? (() => new Date()))();
  const newId = deps.newId ?? randomUUID;
  const who = actor(event);
  const stamp = now.toISOString();

  if (action === "settings-get") return overview(deps.store, requestId, []);

  const body = readBody(event);
  if (body === "too_large") return jsonResult(413, { ok: false, error: "invalid_body", requestId });
  if (body === "invalid") return jsonResult(400, { ok: false, error: "invalid_body", requestId });

  if (action === "settings-post") {
    const input = readSmtpInput(body);
    if (!input) return jsonResult(400, { ok: false, error: "invalid_settings", requestId });
    const current = await deps.store.getSettings();
    if (!input.password && !current?.passwordSet) {
      return jsonResult(400, { ok: false, error: "invalid_settings", requestId });
    }
    if (input.password) {
      try {
        await deps.credentials.putPassword(input.password, stamp, who);
      } catch (error) {
        logEvent({
          requestId,
          route: key,
          status: 503,
          error: "credential_write_failed",
          errorName: safeErrorName(error),
        });
        return jsonResult(503, { ok: false, error: "unavailable", requestId });
      }
    }
    const saved: StoredSettings = {
      host: input.host,
      port: input.port,
      username: input.username,
      passwordSet: true,
      updatedAt: stamp,
      updatedBy: who,
    };
    await deps.store.saveSettings(saved);
    await deps.store.addAudit({
      at: stamp,
      action: "settings_saved",
      outcome: "ok",
      actorSub: who,
      target: input.password ? "password_replaced" : "password_kept",
    });
    return overview(deps.store, requestId, input.password ? [input.password] : []);
  }

  if (action === "connection-test") {
    const input = readSmtpInput(body);
    if (!input) return jsonResult(400, { ok: false, error: "invalid_settings", requestId });
    const current = await deps.store.getSettings();
    if (!input.password && !current?.passwordSet) {
      return jsonResult(400, { ok: false, error: "smtp_unconfigured", requestId });
    }
    const outcome = await deps.mail.verify({
      host: input.host,
      port: input.port,
      username: input.username,
      ...(input.password ? { password: input.password } : {}),
    });
    const failed = mailFailure(outcome, requestId);
    await deps.store.addAudit({
      at: stamp,
      action: "connection_tested",
      outcome: outcome === "ok" ? "ok" : "failed",
      actorSub: who,
      target: input.host,
    });
    if (failed) return safeResult(failed.statusCode, JSON.parse(failed.body) as Json, requestId, input.password ? [input.password] : []);
    const view = await overview(deps.store, requestId, input.password ? [input.password] : []);
    if (view.statusCode !== 200) return view;
    const parsed = JSON.parse(view.body) as Record<string, Json>;
    return safeResult(200, { ...parsed, connected: true, requestId }, requestId, input.password ? [input.password] : []);
  }

  if (action === "test-email") {
    const input = readTestEmailInput(body);
    if (!input) return jsonResult(400, { ok: false, error: "invalid_recipient", requestId });
    const current = await deps.store.getSettings();
    if (!current?.passwordSet) return jsonResult(400, { ok: false, error: "smtp_unconfigured", requestId });
    const sender = await deps.store.getSender(input.senderId);
    if (!sender) return jsonResult(404, { ok: false, error: "sender_not_found", requestId });
    const testId = newId();
    const outcome = await deps.mail.sendTest({
      host: current.host,
      port: current.port,
      username: current.username,
      fromName: sender.fromName,
      fromEmail: sender.fromEmail,
      to: input.to,
      actorSub: who,
    });
    if (outcome === "rate_limited") {
      await deps.store.addAudit({
        at: stamp,
        action: "test_email_limited",
        outcome: "failed",
        actorSub: who,
        target: input.to,
      });
      return jsonResult(429, { ok: false, error: "rate_limited", requestId });
    }
    if (outcome !== "ok") {
      await deps.store.addTest({
        id: testId,
        to: input.to,
        senderId: sender.id,
        outcome: "failed",
        createdAt: stamp,
      });
      await deps.store.addAudit({
        at: stamp,
        action: "test_email",
        outcome: "failed",
        actorSub: who,
        target: input.to,
      });
      return mailFailure(outcome, requestId) ?? jsonResult(502, { ok: false, error: "smtp_failed", requestId });
    }
    await deps.store.addTest({
      id: testId,
      to: input.to,
      senderId: sender.id,
      outcome: "sent",
      createdAt: stamp,
    });
    await deps.store.saveSender({
      ...sender,
      smtpTestStatus: "smtp-accepted",
      smtpAcceptedAt: stamp,
      updatedAt: stamp,
    });
    await deps.store.addAudit({
      at: stamp,
      action: "test_email",
      outcome: "ok",
      actorSub: who,
      target: input.to,
    });
    const view = await overview(deps.store, requestId, []);
    if (view.statusCode !== 200) return view;
    const parsed = JSON.parse(view.body) as Record<string, Json>;
    return safeResult(200, { ...parsed, testId, requestId }, requestId, []);
  }

  if (action === "sender-create") {
    const input = readSenderInput(body);
    if (!input || input === "remove") return jsonResult(400, { ok: false, error: "invalid_sender", requestId });
    const existing = await deps.store.listSenders();
    if (existing.length >= MAX_SENDERS) return jsonResult(400, { ok: false, error: "invalid_sender", requestId });
    const sender: Sender = {
      id: newId().toLowerCase(),
      fromName: input.fromName,
      fromEmail: input.fromEmail,
      smtpTestStatus: "untested",
      smtpAcceptedAt: null,
      updatedAt: stamp,
    };
    await deps.store.saveSender(sender);
    await deps.store.addAudit({
      at: stamp,
      action: "sender_created",
      outcome: "ok",
      actorSub: who,
      target: sender.id,
    });
    return overview(deps.store, requestId, []);
  }

  if (action === "sender-post") {
    const id = senderId(event, key);
    if (!isSenderId(id)) return jsonResult(400, { ok: false, error: "invalid_sender", requestId });
    const input = readSenderInput(body);
    if (!input) return jsonResult(400, { ok: false, error: "invalid_sender", requestId });
    const currentSender = await deps.store.getSender(id);
    if (!currentSender) return jsonResult(404, { ok: false, error: "sender_not_found", requestId });
    if (input === "remove") {
      const removed = await deps.store.deleteSender(id);
      if (!removed) return jsonResult(404, { ok: false, error: "sender_not_found", requestId });
      await deps.store.addAudit({
        at: stamp,
        action: "sender_removed",
        outcome: "ok",
        actorSub: who,
        target: id,
      });
    } else {
      const emailChanged = input.fromEmail !== currentSender.fromEmail;
      await deps.store.saveSender({
        ...currentSender,
        fromName: input.fromName,
        fromEmail: input.fromEmail,
        smtpTestStatus: emailChanged ? "untested" : currentSender.smtpTestStatus,
        smtpAcceptedAt: emailChanged ? null : currentSender.smtpAcceptedAt,
        updatedAt: stamp,
      });
      await deps.store.addAudit({
        at: stamp,
        action: "sender_updated",
        outcome: "ok",
        actorSub: who,
        target: id,
      });
    }
    return overview(deps.store, requestId, []);
  }

  const emails = readAllowlistInput(body);
  if (!emails) return jsonResult(400, { ok: false, error: "invalid_allowlist", requestId });
  await deps.store.saveAllowlist(emails, stamp, who);
  await deps.store.addAudit({
    at: stamp,
    action: "allowlist_saved",
    outcome: "ok",
    actorSub: who,
    target: String(emails.length),
  });
  return overview(deps.store, requestId, []);
}
