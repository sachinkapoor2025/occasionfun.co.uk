import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { describe, expect, it, vi } from "vitest";
import { createMemoryChatStore, handleChat } from "../src/chatbot";
import { completeIdleConversations } from "../src/chat-idle";
import { DISPATCH_STATUSES, dispatchOutbox, type DispatchStore } from "../src/chat-dispatch";
import {
  chatbotEmail,
  emailHandler,
  parseEmailJob,
  processEmailJob,
  queueDisposition,
  smtpFailureKind,
} from "../src/chat-email";
import { createDynamoChatStore } from "../src/chatbot-dynamo";
import {
  CHAT_ACTIVE_QUERY_KEYS,
  CHAT_OUTBOX_QUERY_KEYS,
  CHAT_TRANSACTION_KEYS,
  dynamoLeadingKeysAllow,
} from "../src/leading-keys";
import {
  claimDispatch,
  newOutboxRecord,
  publishDispatch,
  releaseDispatch,
  type OutboxRecord,
} from "../../../src/lib/chatbot/outbox";
import { CONTACT_NOTIFICATION_STATUSES } from "../../../src/lib/chatbot/types";
import { renderContactTemplate } from "../../../scripts/render-contact-template.mjs";
import type { ContactHttpEvent } from "../src/process-enquiry";

const NOW = new Date("2026-11-30T12:00:00.000Z");
const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const template = readFileSync(path.join(packageRoot, "template.yaml"), "utf8");

function event(pathName: string, body: unknown): ContactHttpEvent {
  return {
    rawPath: pathName,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    requestContext: { http: { method: "POST", path: pathName } },
  };
}

const visitor = {
  name: "Ada Lovelace",
  email: "ada@example.com",
  phone: "07700900123",
  companyName: "Analytical Engines",
};

async function openChat(enabled = true) {
  const store = createMemoryChatStore();
  const created = JSON.parse(
    (
      await handleChat(event("/chat/start", visitor), {
        store,
        now: () => NOW,
        chatbotEnabled: enabled,
        newToken: () => "token-token-token-token-token",
      })
    ).body,
  ) as { token: string; conversation: { conversationId: string } };
  return { store, token: created.token, conversationId: created.conversation.conversationId };
}

function dispatchMemory(seed: OutboxRecord[]): DispatchStore & { rows: Map<string, OutboxRecord> } {
  const rows = new Map(seed.map((record) => [record.outboxKey, structuredClone(record)]));
  return {
    rows,
    async queryOutboxDue(status, dueBefore) {
      return {
        records: [...rows.values()]
          .filter((record) => record.notificationStatus === status && record.notificationDueAt <= dueBefore)
          .map((record) => structuredClone(record)),
      };
    },
    async claimOutbox(record, owner, now) {
      const current = rows.get(record.outboxKey);
      const next = current ? claimDispatch(current, now, owner) : null;
      if (!current || !next || current.notificationStatus !== record.notificationStatus) return "conflict";
      rows.set(record.outboxKey, next);
      return "updated";
    },
    async markOutboxPublished(record, owner, messageId, now) {
      const current = rows.get(record.outboxKey);
      const next = current ? publishDispatch(current, now, owner, messageId) : null;
      if (!next) return "conflict";
      rows.set(record.outboxKey, next);
      return "updated";
    },
    async releaseOutbox(record, owner, now) {
      const current = rows.get(record.outboxKey);
      const next = current ? releaseDispatch(current, now, owner) : null;
      if (!next) return "conflict";
      const released = { ...next };
      delete released.dispatchOwner;
      rows.set(record.outboxKey, released);
      return "updated";
    },
  };
}

describe("chat notification outbox", () => {
  it("creates one outbox record for manual completion and ignores a duplicate close", async () => {
    const { store, token, conversationId } = await openChat();
    const auth = { conversationId, token };
    const first = await handleChat(event("/chat/complete", auth), { store, now: () => NOW, chatbotEnabled: true });
    const second = await handleChat(event("/chat/complete", auth), {
      store,
      now: () => new Date("2026-11-30T12:10:00.000Z"),
      chatbotEnabled: true,
    });
    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
    expect(store.outboxRecords()).toHaveLength(1);
    expect(store.outboxRecords()[0]).toMatchObject({
      conversationId,
      closureGeneration: 1,
      notificationStatus: "chat-outbox-pending",
    });
    expect(JSON.stringify(store.outboxRecords()[0])).not.toContain("token");
    expect((await store.read(conversationId))?.notificationStatus).toBe("chat-email-pending");
  });

  it("creates one outbox record when inactivity completes the conversation", async () => {
    const { store, conversationId } = await openChat();
    const opened = await store.read(conversationId);
    const due = new Date("2026-11-30T12:05:01.000Z");
    const summary = await completeIdleConversations({
      now: due,
      store: {
        async queryActiveDue() {
          const current = await store.read(conversationId);
          return { records: current ? [current] : [] };
        },
        read: (id) => store.read(id),
        completeWithOutbox: (id, status, patch, options) => store.completeWithOutbox(id, status, patch, options),
      },
    });
    expect(summary.completed).toBe(1);
    expect(store.outboxRecords()).toHaveLength(1);
    expect(store.outboxRecords()[0]?.closureGeneration).toBe((opened?.closureGeneration ?? 0) + 1);
    expect((await store.read(conversationId))?.closureReason).toBe("INACTIVITY");
  });

  it("writes the conversation and the outbox in one transaction", async () => {
    const sent: TransactWriteCommand[] = [];
    const client = {
      send: async (command: TransactWriteCommand) => {
        if (sent.length === 1) {
          throw Object.assign(new Error("canceled"), {
            name: "TransactionCanceledException",
            CancellationReasons: [{ Code: "ConditionalCheckFailed" }, { Code: "None" }],
          });
        }
        sent.push(command);
        return {};
      },
    };
    const store = createDynamoChatStore("occasionfun-co-uk-leads", client as never);
    const patch = {
      notificationStatus: "chat-email-pending",
      notificationDueAt: NOW.toISOString(),
      closedAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(),
      closureReason: "MANUAL" as const,
      closureGeneration: 1,
    };
    const options = { expectedClosureGeneration: 0, expectedActivityVersion: 2, expiresAt: 1_800_000_000 };
    expect(await store.completeWithOutbox("11111111-1111-4111-8111-111111111111", "chat-active", patch, options)).toBe("updated");
    expect(await store.completeWithOutbox("11111111-1111-4111-8111-111111111111", "chat-active", patch, options)).toBe("conflict");
    const items = sent[0]?.input.TransactItems ?? [];
    expect(items).toHaveLength(2);
    expect(items[0]?.Update?.ConditionExpression).toContain("closureGeneration = :generation");
    expect(items[0]?.Update?.ConditionExpression).toContain("activityVersion = :activityVersion");
    expect(items[1]?.Put?.ConditionExpression).toBe("attribute_not_exists(idempotencyKey)");
    expect(items[1]?.Put?.Item).toMatchObject({
      idempotencyKey: "chat-outbox#11111111-1111-4111-8111-111111111111#1",
      recordType: "chat-outbox",
      closureGeneration: 1,
    });
    expect(items[1]?.Put?.Item).not.toHaveProperty("tokenHash");
    expect(items[1]?.Put?.Item).not.toHaveProperty("messages");
    expect(await store.completeWithOutbox("11111111-1111-4111-8111-111111111111", "chat-active", { ...patch, notificationStatus: "pending" }, options)).toBe("conflict");
  });
});

describe("chat notification dispatch and delivery", () => {
  function pendingOutbox(conversationId: string): OutboxRecord {
    return newOutboxRecord({ conversationId, closureGeneration: 1, expiresAt: 1_800_000_000, now: NOW.toISOString() });
  }

  it("publishes a pending outbox row and recovers a publish that was interrupted", async () => {
    const outbox = pendingOutbox("11111111-1111-4111-8111-111111111111");
    const store = dispatchMemory([outbox]);
    const published: string[] = [];
    let interrupt = true;
    const summary = await dispatchOutbox({
      store,
      now: NOW,
      owner: "dispatcher-1",
      publish: async (job) => {
        published.push(job.outboxKey);
        if (interrupt) throw Object.assign(new Error("socket"), { name: "PublishInterrupted" });
        return "message-1";
      },
    });
    expect(summary.released).toBe(1);
    expect(summary.published).toBe(0);
    expect(store.rows.get(outbox.outboxKey)?.notificationStatus).toBe("chat-outbox-pending");
    interrupt = false;
    const again = await dispatchOutbox({
      store,
      now: new Date(NOW.getTime() + 31_000),
      owner: "dispatcher-2",
      publish: async () => {
        published.push("second");
        return "message-2";
      },
    });
    expect(again.published).toBe(1);
    expect(store.rows.get(outbox.outboxKey)?.notificationStatus).toBe("chat-outbox-published");
    expect(published).toEqual([outbox.outboxKey, "second"]);
  });

  it("publishes again after a crash between queue acceptance and the published mark", async () => {
    const outbox = pendingOutbox("22222222-2222-4222-8222-222222222222");
    const claimed = claimDispatch(outbox, NOW, "dispatcher-1");
    const store = dispatchMemory([{ ...claimed!, notificationDueAt: NOW.toISOString() }]);
    const messages: string[] = [];
    const recovered = await dispatchOutbox({
      store,
      now: new Date(NOW.getTime() + 1_000),
      owner: "dispatcher-2",
      publish: async () => {
        messages.push("second");
        return "message-2";
      },
    });
    expect(recovered.recovered).toBe(1);
    expect(messages).toEqual(["second"]);
    expect(store.rows.get(outbox.outboxKey)?.notificationStatus).toBe("chat-outbox-published");
    expect(store.rows.get(outbox.outboxKey)?.sqsMessageId).toBe("message-2");
  });

  it("claims a job once, sends one email, and ignores a duplicate job", async () => {
    const { store, token, conversationId } = await openChat();
    await handleChat(event("/chat/complete", { conversationId, token }), { store, now: () => NOW, chatbotEnabled: true });
    const sendMail = vi.fn(async () => undefined);
    const job = { conversationId, closureGeneration: 1 };
    const first = await processEmailJob({ store, job, now: NOW, owner: "worker-1", receiveCount: 1, sendMail });
    const second = await processEmailJob({ store, job, now: new Date(NOW.getTime() + 1_000), owner: "worker-2", receiveCount: 1, sendMail });
    expect(first).toBe("ack");
    expect(second).toBe("ack");
    expect(sendMail).toHaveBeenCalledTimes(1);
    const saved = await store.read(conversationId);
    expect(saved?.notificationStatus).toBe("chat-email-sent");
    expect(saved?.emailedGeneration).toBe(1);
    const mail = chatbotEmail(saved!, "[DEMO]");
    expect(mail.text).toContain("Ada Lovelace");
    expect(mail.text).toContain("ada@example.com");
    expect(mail.text).not.toContain(saved?.tokenHash);
    expect(mail.html).toContain("Chatbot Enquiry Received");
    expect(mail.html).toContain("Ada Lovelace");
    expect(mail.html).not.toContain(saved?.tokenHash ?? "token-hash");
    expect(mail.subject).toContain("chatbot enquiry");
  });

  it("lets only one of two workers claim the same job", async () => {
    const { store, token, conversationId } = await openChat();
    await handleChat(event("/chat/complete", { conversationId, token }), { store, now: () => NOW, chatbotEnabled: true });
    const original = store.read.bind(store);
    let reads = 0;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    store.read = async (id) => {
      const value = await original(id);
      reads += 1;
      if (reads === 2) release();
      else await gate;
      return value;
    };
    const sendMail = vi.fn(async () => undefined);
    const job = { conversationId, closureGeneration: 1 };
    const [left, right] = await Promise.all([
      processEmailJob({ store, job, now: NOW, owner: "worker-1", receiveCount: 1, sendMail }),
      processEmailJob({ store, job, now: NOW, owner: "worker-2", receiveCount: 1, sendMail }),
    ]);
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect([left, right].sort()).toEqual(["ack", "retry"]);
    expect((await store.read(conversationId))?.notificationStatus).toBe("chat-email-sent");
  });

  it("retries a temporary SMTP failure and records a permanent one", async () => {
    const retryable = await openChat();
    await handleChat(event("/chat/complete", { conversationId: retryable.conversationId, token: retryable.token }), {
      store: retryable.store,
      now: () => NOW,
      chatbotEnabled: true,
    });
    const temporary = await processEmailJob({
      store: retryable.store,
      job: { conversationId: retryable.conversationId, closureGeneration: 1 },
      now: NOW,
      owner: "worker-1",
      receiveCount: 1,
      sendMail: async () => {
        throw Object.assign(new Error("busy"), { name: "SmtpBusy", responseCode: 450 });
      },
    });
    expect(temporary).toBe("retry");
    expect(queueDisposition(temporary, 1)).toBe("retry");
    expect((await retryable.store.read(retryable.conversationId))?.notificationStatus).toBe("chat-email-sending");

    const permanent = await openChat();
    await handleChat(event("/chat/complete", { conversationId: permanent.conversationId, token: permanent.token }), {
      store: permanent.store,
      now: () => NOW,
      chatbotEnabled: true,
    });
    const failed = await processEmailJob({
      store: permanent.store,
      job: { conversationId: permanent.conversationId, closureGeneration: 1 },
      now: NOW,
      owner: "worker-1",
      receiveCount: 1,
      sendMail: async () => {
        throw Object.assign(new Error("rejected"), { name: "SmtpRejected", responseCode: 550 });
      },
    });
    expect(smtpFailureKind({ responseCode: 550 })).toBe("permanent");
    expect(failed).toBe("ack");
    expect(queueDisposition(failed, 1)).toBe("delete");
    expect((await permanent.store.read(permanent.conversationId))?.notificationStatus).toBe("chat-email-failed");
    expect(queueDisposition("retry", 5)).toBe("dlq");
  });

  it("sends a second copy when SMTP accepted the first and the success write did not finish", async () => {
    const { store, token, conversationId } = await openChat();
    await handleChat(event("/chat/complete", { conversationId, token }), { store, now: () => NOW, chatbotEnabled: true });
    const inner = store.applyPatch.bind(store);
    let sentWrites = 0;
    store.applyPatch = async (id, status, patch, options) => {
      if (patch.notificationStatus === "chat-email-sent" && sentWrites === 0) {
        sentWrites += 1;
        throw Object.assign(new Error("expired"), { name: "WorkerCrashed" });
      }
      return inner(id, status, patch, options);
    };
    const sendMail = vi.fn(async () => undefined);
    const job = { conversationId, closureGeneration: 1 };
    const crashed = await processEmailJob({ store, job, now: NOW, owner: "worker-1", receiveCount: 1, sendMail });
    expect(crashed).toBe("retry");
    expect((await store.read(conversationId))?.notificationStatus).toBe("chat-email-sending");
    const later = new Date(NOW.getTime() + 180_000);
    const recovered = await processEmailJob({ store, job, now: later, owner: "worker-2", receiveCount: 2, sendMail });
    expect(recovered).toBe("ack");
    expect(sendMail).toHaveBeenCalledTimes(2);
    expect((await store.read(conversationId))?.notificationStatus).toBe("chat-email-sent");
  });

  it("returns a queue failure for an invalid body and does not call SMTP", async () => {
    const sendMail = vi.fn(async () => undefined);
    const result = await emailHandler(
      { Records: [{ messageId: "bad-1", body: "not-json", attributes: { ApproximateReceiveCount: "5" } }] },
      { sendMail },
    );
    expect(parseEmailJob("not-json")).toBeNull();
    expect(result.batchItemFailures).toEqual([{ itemIdentifier: "bad-1" }]);
    expect(queueDisposition("retry", 5)).toBe("dlq");
    expect(sendMail).not.toHaveBeenCalled();
  });
});

describe("chat notification boundaries", () => {
  it("keeps contact retry on pending and sending only", () => {
    const source = readFileSync(path.join(packageRoot, "src/process-enquiry.ts"), "utf8");
    const retry = source.slice(source.indexOf("export async function retryDueNotifications"));
    expect(retry).toContain('listDue("pending"');
    expect(retry).toContain('"sending"');
    expect(retry).not.toContain("chat-outbox");
    expect(retry).not.toContain("chat-email");
    for (const status of DISPATCH_STATUSES) {
      expect(CONTACT_NOTIFICATION_STATUSES).not.toContain(status);
    }
  });

  it("rejects Dynamo requests that omit the partition key", () => {
    for (const allowed of [CHAT_TRANSACTION_KEYS, CHAT_ACTIVE_QUERY_KEYS, CHAT_OUTBOX_QUERY_KEYS]) {
      expect(dynamoLeadingKeysAllow(allowed, undefined)).toBe(false);
      expect(dynamoLeadingKeysAllow(allowed, null)).toBe(false);
      expect(dynamoLeadingKeysAllow(allowed, [])).toBe(false);
    }
    expect(dynamoLeadingKeysAllow(CHAT_TRANSACTION_KEYS, ["chat#11111111-1111-4111-8111-111111111111", "chat-outbox#11111111-1111-4111-8111-111111111111#1"])).toBe(true);
    expect(dynamoLeadingKeysAllow(CHAT_TRANSACTION_KEYS, ["chat#11111111-1111-4111-8111-111111111111", "lead-1"])).toBe(false);
    expect(dynamoLeadingKeysAllow(CHAT_ACTIVE_QUERY_KEYS, ["chat-active"])).toBe(true);
    expect(dynamoLeadingKeysAllow(CHAT_ACTIVE_QUERY_KEYS, ["pending"])).toBe(false);
    expect(dynamoLeadingKeysAllow(CHAT_OUTBOX_QUERY_KEYS, ["chat-outbox-pending"])).toBe(true);
    expect(dynamoLeadingKeysAllow(CHAT_OUTBOX_QUERY_KEYS, ["sending"])).toBe(false);
    const conditions = template.match(/ForAllValues:/g) ?? [];
    const present = template.match(/dynamodb:LeadingKeys: "false"/g) ?? [];
    expect(present.length).toBe(conditions.length);
    expect(present.length).toBeGreaterThan(0);
  });

  it("does not accept a new visitor message while disabled, and still completes the open chat", async () => {
    const { store, token, conversationId } = await openChat();
    const message = await handleChat(
      event("/chat/message", { conversationId, token, clientMessageId: "33333333-3333-4333-8333-333333333333", message: "A new question" }),
      { store, now: () => new Date("2026-11-30T12:01:00.000Z"), chatbotEnabled: false },
    );
    const start = await handleChat(event("/chat/start", visitor), { store, now: () => NOW, chatbotEnabled: false });
    const due = new Date("2026-11-30T12:05:01.000Z");
    const idle = await completeIdleConversations({
      now: due,
      store: {
        async queryActiveDue() {
          const current = await store.read(conversationId);
          return { records: current?.notificationStatus === "chat-active" ? [current] : [] };
        },
        read: (id) => store.read(id),
        completeWithOutbox: (id, status, patch, options) => store.completeWithOutbox(id, status, patch, options),
      },
    });
    expect(message.statusCode).toBe(404);
    expect(start.statusCode).toBe(404);
    expect(idle.completed).toBe(1);
    expect((await store.read(conversationId))?.notificationStatus).toBe("chat-email-pending");
    expect(store.outboxRecords()).toHaveLength(1);
  });

  it("gives only the email worker the SMTP secret and only the dispatcher the queue send", () => {
    const dispatchRole = template.slice(template.indexOf("  ChatDispatchFunctionRole:"), template.indexOf("  ChatDispatchFunction:"));
    const workerRole = template.slice(template.indexOf("  ChatEmailWorkerRole:"), template.indexOf("  ChatEmailWorkerFunction:"));
    const idleRole = template.slice(template.indexOf("  ChatIdleFunctionRole:"), template.indexOf("  ChatIdleFunction:"));
    expect(dispatchRole).toContain("sqs:SendMessage");
    expect(dispatchRole).toContain("chat-outbox-pending");
    expect(dispatchRole).toContain("chat-outbox-publishing");
    expect(dispatchRole).not.toContain("secretsmanager:GetSecretValue");
    expect(dispatchRole).not.toContain("sqs:ReceiveMessage");
    expect(workerRole).toContain("secretsmanager:GetSecretValue");
    expect(workerRole).toContain("sqs:ReceiveMessage");
    expect(workerRole).toContain("sqs:DeleteMessage");
    expect(workerRole).toContain("sqs:ChangeMessageVisibility");
    expect(workerRole).not.toContain("sqs:SendMessage");
    expect(workerRole).not.toContain("chat-outbox#*");
    expect(idleRole).not.toContain("secretsmanager:GetSecretValue");
    expect(idleRole).not.toContain("sqs:");
    expect(template).toContain("QueueName: occasionfun-co-uk-chat-email");
    expect(template).toContain("QueueName: occasionfun-co-uk-chat-email-dlq");
    expect(template).toContain("VisibilityTimeout: 180");
    expect(template).toContain("MessageRetentionPeriod: 345600");
    expect(template).toContain("MessageRetentionPeriod: 1209600");
    expect(template).toContain("maxReceiveCount: 5");
    expect(template).toContain("deadLetterTargetArn: !GetAtt ChatEmailDLQ.Arn");
    const chatRegion = template.slice(template.indexOf("  # BEGIN DEMO CHAT RESOURCES"), template.indexOf("  # END DEMO CHAT RESOURCES"));
    expect(chatRegion).not.toContain("marketing");
    const production = renderContactTemplate(template, "prod");
    expect(production).not.toContain("ChatEmailQueue");
    expect(production).not.toContain("ChatEmailWorkerFunction");
    expect(production).not.toContain("occasionfun-co-uk-chat-email");
    expect(production).not.toContain("/chat/start");
    expect(production).not.toContain("/chat/message");
    expect(production).not.toContain("/chat/checkpoint");
    expect(production).not.toContain("/chat/complete");
    expect(production).not.toContain("/chat/status");
    expect(production).not.toContain("/chat/interpret");
    expect(production).not.toContain("CHATBOT_ENABLED");
    expect(production).not.toContain("ChatIdleFunction");
    expect(production).not.toContain("ChatDispatchFunction");
    expect(production).not.toContain("ChatEmailDLQ");
    expect(production).not.toContain("BEGIN DEMO CHAT");
    expect(template).toContain("CHATBOT_ENABLED: \"true\"");
    expect(template).toContain("Path: /chat/start");
    expect(template).toContain("Path: /contact");
  });
});

describe("demo chat interpretation route", () => {
  function chatRoute(name: string): string {
    const routes = template.slice(template.indexOf("# BEGIN DEMO CHAT ROUTES"), template.indexOf("# END DEMO CHAT ROUTES"));
    const start = routes.indexOf(`        ${name}:`);
    expect(start).toBeGreaterThanOrEqual(0);
    const rest = routes.slice(start);
    const next = rest.slice(1).search(/\n        [A-Za-z]/);
    return next === -1 ? rest : rest.slice(0, next + 1);
  }

  it("declares POST /chat/interpret on the Contact HTTP API without an authorizer", () => {
    const routes = template.slice(template.indexOf("  ContactFunction:"), template.indexOf("  ContactRetryFunction:"));
    expect(routes).toContain("# BEGIN DEMO CHAT ROUTES");
    const interpret = chatRoute("PostChatInterpret");
    expect(interpret).toContain("Type: HttpApi");
    expect(interpret).toContain("ApiId: !Ref ContactHttpApi");
    expect(interpret).toContain("Path: /chat/interpret");
    expect(interpret).toContain("Method: POST");
    expect(interpret).not.toMatch(/Authorizer|Auth:/);
    const existing = [
      ["PostChatStart", "/chat/start", "POST"],
      ["PostChatVisitorMessage", "/chat/message", "POST"],
      ["PostChatCheckpoint", "/chat/checkpoint", "POST"],
      ["PostChatComplete", "/chat/complete", "POST"],
      ["GetChatStatus", "/chat/status", "GET"],
    ] as const;
    for (const [name, pathName, method] of existing) {
      const block = chatRoute(name);
      expect(block).toContain("Type: HttpApi");
      expect(block).toContain("ApiId: !Ref ContactHttpApi");
      expect(block).toContain(`Path: ${pathName}`);
      expect(block).toContain(`Method: ${method}`);
      expect(block).not.toMatch(/Authorizer|Auth:/);
      expect(block).not.toContain("/chat/interpret");
    }
    expect(renderContactTemplate(template, "prod")).not.toContain("/chat/interpret");
  });
});
