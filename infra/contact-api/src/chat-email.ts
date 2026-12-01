import { randomUUID } from "node:crypto";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { GetSecretValueCommand, SecretsManagerClient } from "@aws-sdk/client-secrets-manager";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import nodemailer from "nodemailer";
import {
  canClaimEmail,
  claimEmailPatch,
  emailFailedPatch,
  emailSentPatch,
  releaseEmailLockPatch,
  type ChatPatch,
} from "../../../src/lib/chatbot/lifecycle";
import { safeReplyTo, transcriptHtml, transcriptSubject, transcriptText } from "../../../src/lib/chatbot/transcript";
import {
  CHAT_EMAIL_FAILED,
  CHAT_EMAIL_SENDING,
  CHAT_EMAIL_SENT,
  type ChatRecord,
} from "../../../src/lib/chatbot/types";
import { createDynamoChatStore } from "./chatbot-dynamo";

export const CHAT_EMAIL_MAX_RECEIVES = 5;

export type EmailJob = {
  conversationId: string;
  closureGeneration: number;
};

export type EmailOutcome = "ack" | "retry";

export type EmailStore = {
  read(conversationId: string): Promise<ChatRecord | null>;
  applyPatch(
    conversationId: string,
    expectedStatus: string,
    patch: ChatPatch,
    options?: { expectedClosureGeneration?: number },
  ): Promise<"updated" | "conflict">;
};

type SqsRecord = {
  messageId: string;
  body: string;
  attributes?: { ApproximateReceiveCount?: string };
};

/**
 * SMTP acceptance and the success write are two steps. If the process dies
 * after the server accepts the message, the queue makes the job visible again
 * and the worker sends a second copy. Delivery is at least once.
 */
export async function processEmailJob(input: {
  store: EmailStore;
  job: EmailJob;
  now: Date;
  owner?: string;
  receiveCount: number;
  sendMail: (record: ChatRecord) => Promise<void>;
}): Promise<EmailOutcome> {
  const record = await input.store.read(input.job.conversationId);
  if (!record || record.closureGeneration !== input.job.closureGeneration) return "ack";
  if (
    record.notificationStatus === CHAT_EMAIL_SENT ||
    record.notificationStatus === CHAT_EMAIL_FAILED ||
    record.emailedGeneration >= record.closureGeneration
  ) {
    return "ack";
  }
  if (record.notificationStatus === CHAT_EMAIL_SENDING && record.notificationDueAt > input.now.toISOString()) return "retry";
  if (!canClaimEmail(record, input.now)) {
    if (record.notificationStatus !== CHAT_EMAIL_FAILED) {
      await input.store.applyPatch(record.conversationId, record.notificationStatus, emailFailedPatch(input.now), {
        expectedClosureGeneration: record.closureGeneration,
      });
    }
    return "ack";
  }
  const owner = input.owner ?? randomUUID();
  const claim = claimEmailPatch(record, input.now, owner);
  if (!claim) return "retry";
  const claimed = await input.store.applyPatch(record.conversationId, record.notificationStatus, claim, {
    expectedClosureGeneration: record.closureGeneration,
  });
  if (claimed !== "updated") return "retry";
  const held = { ...record, ...claim };
  try {
    await input.sendMail(held);
  } catch (error) {
    const permanent = smtpFailureKind(error) === "permanent";
    await input.store.applyPatch(
      held.conversationId,
      held.notificationStatus,
      permanent ? emailFailedPatch(input.now) : releaseEmailLockPatch(input.now),
      { expectedClosureGeneration: held.closureGeneration },
    );
    console.error(
      JSON.stringify({
        event: "chat-email-send-failed",
        conversationId: held.conversationId,
        closureGeneration: held.closureGeneration,
        failure: permanent ? "permanent" : "retryable",
        receiveCount: input.receiveCount,
        errorName: error instanceof Error ? error.name : "Error",
      }),
    );
    if (permanent) return "ack";
    return "retry";
  }
  try {
    await input.store.applyPatch(held.conversationId, held.notificationStatus, emailSentPatch(held, input.now), {
      expectedClosureGeneration: held.closureGeneration,
    });
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "chat-email-unrecorded",
        conversationId: held.conversationId,
        closureGeneration: held.closureGeneration,
        errorName: error instanceof Error ? error.name : "Error",
      }),
    );
    return "retry";
  }
  return "ack";
}

export function smtpFailureKind(error: unknown): "permanent" | "retryable" {
  if (!error || typeof error !== "object" || !("responseCode" in error)) return "retryable";
  const code = Number(error.responseCode);
  if (code >= 500 && code < 600) return "permanent";
  return "retryable";
}

export function chatbotEmail(
  record: ChatRecord,
  prefix: string | undefined,
): { subject: string; text: string; html: string; replyTo?: string } {
  return {
    subject: transcriptSubject(prefix),
    text: transcriptText(record),
    html: transcriptHtml(record),
    ...(safeReplyTo(record.email) ? { replyTo: safeReplyTo(record.email) } : {}),
  };
}

export function queueDisposition(
  outcome: EmailOutcome,
  receiveCount: number,
  maxReceiveCount = CHAT_EMAIL_MAX_RECEIVES,
): "delete" | "retry" | "dlq" {
  if (outcome === "ack") return "delete";
  if (receiveCount >= maxReceiveCount) return "dlq";
  return "retry";
}

export function parseEmailJob(body: string): EmailJob | null {
  try {
    const parsed = JSON.parse(body) as { conversationId?: unknown; closureGeneration?: unknown };
    if (typeof parsed.conversationId !== "string" || !/^[0-9a-f-]{36}$/i.test(parsed.conversationId)) return null;
    if (!Number.isInteger(parsed.closureGeneration)) return null;
    return { conversationId: parsed.conversationId, closureGeneration: Number(parsed.closureGeneration) };
  } catch {
    return null;
  }
}

function receiveCount(record: SqsRecord): number {
  const count = Number(record.attributes?.ApproximateReceiveCount ?? "1");
  return Number.isInteger(count) && count > 0 ? count : 1;
}

export async function emailHandler(
  event: { Records?: SqsRecord[] },
  overrides?: {
    store?: EmailStore;
    now?: Date;
    sendMail?: (record: ChatRecord) => Promise<void>;
  },
): Promise<{ batchItemFailures: Array<{ itemIdentifier: string }> }> {
  const sendMail = overrides?.sendMail ?? sendChatMail;
  const failures: Array<{ itemIdentifier: string }> = [];
  let store = overrides?.store;
  let acked = 0;
  for (const record of event.Records ?? []) {
    const job = parseEmailJob(record.body);
    if (!job) {
      failures.push({ itemIdentifier: record.messageId });
      continue;
    }
    store ??= defaultStore();
    try {
      const outcome = await processEmailJob({
        store,
        job,
        now: overrides?.now ?? new Date(),
        receiveCount: receiveCount(record),
        sendMail,
      });
      if (outcome === "retry") failures.push({ itemIdentifier: record.messageId });
      else acked += 1;
    } catch (error) {
      console.error(JSON.stringify({ event: "chat-email-failed", errorName: error instanceof Error ? error.name : "Error" }));
      failures.push({ itemIdentifier: record.messageId });
    }
  }
  console.info(
    JSON.stringify({
      event: "chat-email-finished",
      received: event.Records?.length ?? 0,
      acked,
      retried: failures.length,
    }),
  );
  return { batchItemFailures: failures };
}

function defaultStore(): EmailStore {
  const tableName = process.env.LEADS_TABLE_NAME;
  if (!tableName) throw new Error("LEADS_TABLE_NAME is required");
  return createDynamoChatStore(tableName, DynamoDBDocumentClient.from(new DynamoDBClient({})));
}

type SmtpSettings = { hostname: string; port: number; username: string; password: string };

function parseSmtpSecret(raw: string): SmtpSettings {
  const parsed = JSON.parse(raw) as { hostname?: unknown; port?: unknown; username?: unknown; password?: unknown };
  const port = typeof parsed.port === "number" ? parsed.port : Number(parsed.port);
  if (
    typeof parsed.hostname !== "string" ||
    parsed.hostname.length === 0 ||
    port !== 465 ||
    typeof parsed.username !== "string" ||
    parsed.username.length === 0 ||
    typeof parsed.password !== "string" ||
    parsed.password.length === 0
  ) {
    throw Object.assign(new Error("SmtpSecretInvalid"), { name: "SmtpSecretInvalid" });
  }
  return { hostname: parsed.hostname, port, username: parsed.username, password: parsed.password };
}

async function sendChatMail(record: ChatRecord): Promise<void> {
  const secretArn = process.env.SMTP_SECRET_ARN;
  if (!secretArn) throw Object.assign(new Error("SmtpSecretMissing"), { name: "SmtpSecretMissing" });
  const secrets = new SecretsManagerClient({});
  const result = await secrets.send(new GetSecretValueCommand({ SecretId: secretArn }));
  if (!result.SecretString) throw Object.assign(new Error("SmtpSecretMissing"), { name: "SmtpSecretMissing" });
  const settings = parseSmtpSecret(result.SecretString);
  const message = chatbotEmail(record, process.env.NOTIFICATION_SUBJECT_PREFIX);
  const transport = nodemailer.createTransport({
    host: settings.hostname,
    port: settings.port,
    secure: true,
    auth: { user: settings.username, pass: settings.password },
    connectionTimeout: 4000,
    greetingTimeout: 4000,
    socketTimeout: 4000,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  await transport.sendMail({
    from: process.env.SMTP_FROM,
    to: process.env.SMTP_TO,
    ...(message.replyTo ? { replyTo: message.replyTo } : {}),
    subject: message.subject,
    text: message.text,
    html: message.html,
  });
}
