import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { QueryCommand } from "@aws-sdk/lib-dynamodb";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isContactNotificationStatus, type ChatRecord } from "../../../src/lib/chatbot/types";
import { renderContactTemplate } from "../../../scripts/render-contact-template.mjs";
import { createDynamoChatStore } from "../src/chatbot-dynamo";
import { completeIdleConversations, idleHandler, type IdleStore } from "../src/chat-idle";

const NOW = new Date("2026-11-30T12:05:01.000Z");
const VISITOR_AT = "2026-11-30T12:00:00.000Z";
const ASSISTANT_AT = "2026-11-30T12:00:10.000Z";
const DUE_AT = "2026-11-30T12:05:00.000Z";
const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function record(overrides: Partial<ChatRecord> = {}): ChatRecord {
  return {
    conversationId: "11111111-1111-4111-8111-111111111111",
    tokenHash: "capability-token-hash",
    name: "Visitor Name",
    email: "visitor@example.com",
    phone: "07000000000",
    companyName: "Example Co",
    notificationStatus: "chat-active",
    notificationDueAt: DUE_AT,
    createdAt: VISITOR_AT,
    updatedAt: VISITOR_AT,
    lastMessageAt: VISITOR_AT,
    lastActivityAt: VISITOR_AT,
    activityVersion: 1,
    expiresAt: 1_800_000_000,
    closedAt: null,
    reopenedAt: null,
    closureReason: null,
    closureGeneration: 0,
    emailedGeneration: 0,
    emailAttemptCount: 0,
    messages: [
      {
        messageId: "m-1",
        role: "visitor",
        content: "private transcript",
        createdAt: VISITOR_AT,
        sequence: 1,
      },
    ],
    visitorMessageCount: 1,
    ...overrides,
  };
}

function createMemory(initial: ChatRecord[]) {
  const rows = new Map(initial.map((item) => [item.conversationId, structuredClone(item)]));
  const patched: string[] = [];
  const outboxKeys = new Set<string>();
  let updates = 0;
  const store: IdleStore & { rows: Map<string, ChatRecord>; outboxKeys: Set<string> } = {
    outboxKeys,
    rows,
    async queryActiveDue(dueBefore, limit, cursor) {
      const dueAt = typeof cursor?.notificationDueAt === "string" ? cursor.notificationDueAt : undefined;
      const conversationId = typeof cursor?.conversationId === "string" ? cursor.conversationId : undefined;
      const due = [...rows.values()]
        .filter((row) => row.notificationStatus === "chat-active" && row.notificationDueAt <= dueBefore)
        .filter((row) => {
          if (!dueAt || !conversationId) return true;
          return (
            row.notificationDueAt > dueAt ||
            (row.notificationDueAt === dueAt && row.conversationId > conversationId)
          );
        })
        .sort(
          (left, right) =>
            left.notificationDueAt.localeCompare(right.notificationDueAt) ||
            left.conversationId.localeCompare(right.conversationId),
        );
      const records = due.slice(0, limit);
      const last = records[records.length - 1];
      const cursorNext =
        last && records.length < due.length
          ? { notificationDueAt: last.notificationDueAt, conversationId: last.conversationId }
          : undefined;
      return {
        records: records.map((row) => structuredClone(row)),
        ...(cursorNext ? { cursor: cursorNext } : {}),
      };
    },
    async read(conversationId) {
      const row = rows.get(conversationId);
      return row ? structuredClone(row) : null;
    },
    async completeWithOutbox(conversationId, expectedStatus, patch, options) {
      const row = rows.get(conversationId);
      if (!row || row.notificationStatus !== expectedStatus) return "conflict";
      if (patch.notificationStatus !== "chat-email-pending") return "conflict";
      if (isContactNotificationStatus(row.notificationStatus) || isContactNotificationStatus(patch.notificationStatus)) {
        return "conflict";
      }
      if (options?.dueBefore && row.notificationDueAt > options.dueBefore) return "conflict";
      if (options?.expectedClosureGeneration !== undefined && row.closureGeneration !== options.expectedClosureGeneration) {
        return "conflict";
      }
      if (options?.expectedActivityVersion !== undefined && row.activityVersion !== options.expectedActivityVersion) {
        return "conflict";
      }
      const key = `chat-outbox#${conversationId}#${patch.closureGeneration}`;
      if (outboxKeys.has(key)) return "conflict";
      patched.push(conversationId);
      updates += 1;
      outboxKeys.add(key);
      rows.set(conversationId, { ...row, ...patch });
      return "updated";
    },
  };
  return { store, rows, patched, updates: () => updates };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("chat idle completion", () => {
  it("completes a due active conversation without sending email", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const { store, rows } = createMemory([record(), record({ conversationId: "22222222-2222-4222-8222-222222222222", notificationDueAt: "2026-11-30T12:10:00.000Z" })]);
    const summary = await idleHandler({ detail: "schedule" }, { store, now: NOW });

    expect(summary.completed).toBe(1);
    expect(summary.skipped).toBe(0);
    const saved = rows.get("11111111-1111-4111-8111-111111111111");
    expect(saved?.notificationStatus).toBe("chat-email-pending");
    expect(saved?.closureReason).toBe("INACTIVITY");
    expect(saved?.closureGeneration).toBe(1);
    expect(saved?.activityVersion).toBe(1);
    expect(saved?.lastActivityAt).toBe(VISITOR_AT);
    expect(saved?.emailAttemptCount).toBe(0);
    expect(saved?.emailedGeneration).toBe(0);
    expect(store.outboxKeys.size).toBe(1);
    expect(saved?.messages[0]?.content).toBe("private transcript");
    expect(rows.get("22222222-2222-4222-8222-222222222222")?.notificationStatus).toBe("chat-active");
    const logged = info.mock.calls.map((call) => String(call[0])).join("\n");
    expect(logged).toContain("chat-idle-finished");
    expect(logged).not.toContain("visitor@example.com");
    expect(logged).not.toContain("private transcript");
    expect(logged).not.toContain("capability-token-hash");
    expect(logged).not.toContain("Visitor Name");
  });

  it("does not complete a conversation after a newer visitor message", async () => {
    const { store, rows } = createMemory([record()]);
    const original = store.read.bind(store);
    store.read = async (conversationId) => {
      const live = rows.get(conversationId);
      if (live) {
        live.activityVersion += 1;
        live.lastActivityAt = NOW.toISOString();
        live.notificationDueAt = "2026-11-30T12:10:01.000Z";
      }
      return original(conversationId);
    };

    const summary = await completeIdleConversations({ store, now: NOW });
    const saved = rows.get("11111111-1111-4111-8111-111111111111");
    expect(summary.completed).toBe(0);
    expect(summary.skipped).toBe(1);
    expect(saved?.notificationStatus).toBe("chat-active");
    expect(saved?.activityVersion).toBe(2);
    expect(saved?.closureGeneration).toBe(0);
  });

  it("does not let a checkpoint postpone completion", async () => {
    const { store, rows } = createMemory([
      record({ updatedAt: "2026-11-30T12:04:30.000Z" }),
    ]);
    const summary = await completeIdleConversations({ store, now: NOW });
    const saved = rows.get("11111111-1111-4111-8111-111111111111");
    expect(summary.completed).toBe(1);
    expect(saved?.notificationStatus).toBe("chat-email-pending");
    expect(saved?.activityVersion).toBe(1);
    expect(saved?.lastActivityAt).toBe(VISITOR_AT);
  });

  it("does not let a bot response postpone completion", async () => {
    const { store, rows } = createMemory([
      record({
        lastMessageAt: ASSISTANT_AT,
        updatedAt: ASSISTANT_AT,
        messages: [
          {
            messageId: "m-1",
            role: "visitor",
            content: "private transcript",
            createdAt: VISITOR_AT,
            sequence: 1,
          },
          {
            messageId: "m-2",
            role: "assistant",
            content: "bot reply that must not move the deadline",
            createdAt: ASSISTANT_AT,
            sequence: 2,
          },
        ],
      }),
    ]);
    const summary = await completeIdleConversations({ store, now: NOW });
    const saved = rows.get("11111111-1111-4111-8111-111111111111");
    expect(summary.completed).toBe(1);
    expect(saved?.notificationStatus).toBe("chat-email-pending");
    expect(saved?.notificationDueAt).toBe(NOW.toISOString());
    expect(saved?.activityVersion).toBe(1);
    expect(saved?.lastActivityAt).toBe(VISITOR_AT);
    expect(saved?.messages).toHaveLength(2);
  });

  it("ignores a conversation that is already completed or no longer stored", async () => {
    const completed = record({
      conversationId: "33333333-3333-4333-8333-333333333333",
      notificationStatus: "chat-email-sent",
      closureReason: "INACTIVITY",
      closureGeneration: 1,
      closedAt: "2026-11-30T12:04:00.000Z",
    });
    const missing = record({ conversationId: "44444444-4444-4444-8444-444444444444" });
    const { store, rows, patched } = createMemory([completed]);
    store.queryActiveDue = async () => ({
      records: [structuredClone({ ...completed, notificationStatus: "chat-active", closureGeneration: 0 }), missing],
    });

    const summary = await completeIdleConversations({ store, now: NOW });
    expect(summary.completed).toBe(0);
    expect(summary.skipped).toBe(2);
    expect(patched).toEqual([]);
    expect(rows.get(completed.conversationId)?.notificationStatus).toBe("chat-email-sent");
    expect(rows.get(completed.conversationId)?.closureGeneration).toBe(1);
  });

  it("lets only one of two concurrent invocations complete the conversation", async () => {
    const { store, rows, updates } = createMemory([record()]);
    let reads = 0;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const original = store.read.bind(store);
    store.read = async (conversationId) => {
      const value = await original(conversationId);
      reads += 1;
      if (reads === 2) release();
      else await gate;
      return value;
    };

    const [first, second] = await Promise.all([
      completeIdleConversations({ store, now: NOW }),
      completeIdleConversations({ store, now: NOW }),
    ]);
    const saved = rows.get("11111111-1111-4111-8111-111111111111");
    expect(updates()).toBe(1);
    expect(first.completed + second.completed).toBe(1);
    expect(first.conflicts + second.conflicts).toBe(1);
    expect(saved?.notificationStatus).toBe("chat-email-pending");
    expect(saved?.closureGeneration).toBe(1);
  });

  it("walks every due page and stops at the page limit", async () => {
    const due = [1, 2, 3, 4, 5].map((index) =>
      record({
        conversationId: `55555555-5555-4555-8555-55555555555${index}`,
        notificationDueAt: `2026-11-30T12:0${index}:00.000Z`,
      }),
    );
    const all = createMemory(due);
    const summary = await completeIdleConversations({ store: all.store, now: NOW, pageSize: 2, maxPages: 10 });
    expect(summary.pages).toBe(3);
    expect(summary.completed).toBe(5);
    expect(summary.moreRemaining).toBe(false);

    const bounded = createMemory(due);
    const partial = await completeIdleConversations({ store: bounded.store, now: NOW, pageSize: 2, maxPages: 1 });
    expect(partial.pages).toBe(1);
    expect(partial.completed).toBe(2);
    expect(partial.moreRemaining).toBe(true);
    expect([...bounded.rows.values()].filter((row) => row.notificationStatus === "chat-active")).toHaveLength(3);
  });

  it("does not process contact records", async () => {
    const contact = record({
      conversationId: "66666666-6666-4666-8666-666666666666",
      notificationStatus: "pending",
      notificationDueAt: "2026-11-30T11:00:00.000Z",
    });
    const due = record();
    const { store, rows, patched } = createMemory([contact, due]);
    store.queryActiveDue = async () => ({ records: [structuredClone(contact), structuredClone(due)] });

    const summary = await completeIdleConversations({ store, now: NOW });
    expect(summary.completed).toBe(1);
    expect(summary.skipped).toBe(1);
    expect(patched).toEqual([due.conversationId]);
    expect(rows.get(contact.conversationId)?.notificationStatus).toBe("pending");
    expect(rows.get(contact.conversationId)?.email).toBe("visitor@example.com");
    expect(rows.get(due.conversationId)?.notificationStatus).toBe("chat-email-pending");
  });

  it("queries only chat-active index pages and drops contact items", async () => {
    const chat = record();
    const sent: QueryCommand[] = [];
    const client = {
      send: async (command: QueryCommand) => {
        sent.push(command);
        if (sent.length === 1) {
          return {
            Items: [
              { idempotencyKey: "lead-1", notificationStatus: "pending", email: "lead@example.com", name: "Lead" },
              { ...chat, recordType: "chat", notificationStatus: "pending" },
              { ...chat, recordType: "chat", idempotencyKey: `chat#${chat.conversationId}` },
            ],
            LastEvaluatedKey: { idempotencyKey: "cursor-1" },
          };
        }
        return { Items: [] };
      },
    };
    const store = createDynamoChatStore("occasionfun-co-uk-leads", client as never);
    const first = await store.queryActiveDue(NOW.toISOString(), 25);
    const second = await store.queryActiveDue(NOW.toISOString(), 25, first.cursor);

    expect(first.records.map((item) => item.conversationId)).toEqual([chat.conversationId]);
    expect(second.records).toEqual([]);
    expect(sent).toHaveLength(2);
    expect(sent[0]).toBeInstanceOf(QueryCommand);
    expect(sent[0]?.input.IndexName).toBe("notification-due");
    expect(sent[0]?.input.ExpressionAttributeValues).toEqual({ ":status": "chat-active", ":due": NOW.toISOString() });
    expect(sent[1]?.input.ExclusiveStartKey).toEqual({ idempotencyKey: "cursor-1" });
    expect(JSON.stringify(sent)).not.toContain("lead@example.com");
  });

  it("logs a failure name without the error message", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { store } = createMemory([]);
    store.queryActiveDue = async () => {
      throw Object.assign(new Error("visitor@example.com private transcript"), { name: "QueryFailed" });
    };
    await expect(idleHandler(undefined, { store, now: NOW })).rejects.toThrow("visitor@example.com");
    const logged = errorLog.mock.calls.map((call) => String(call[0])).join("\n");
    expect(logged).toContain("chat-idle-failed");
    expect(logged).toContain("QueryFailed");
    expect(logged).not.toContain("visitor@example.com");
    expect(logged).not.toContain("private transcript");
  });
});

describe("chat idle template", () => {
  const template = readFileSync(path.join(packageRoot, "template.yaml"), "utf8");
  const source = readFileSync(path.join(packageRoot, "src/chat-idle.ts"), "utf8");
  const handler = readFileSync(path.join(packageRoot, "src/handler.ts"), "utf8");
  const role = template.slice(template.indexOf("  ChatIdleFunctionRole:"), template.indexOf("  ChatIdleFunction:"));

  it("keeps the idle worker off SMTP, SQS, and contact writes", () => {
    expect(source).not.toMatch(/nodemailer|sendMail|SMTP|secretsmanager|deliver\(|sqs/i);
    expect(role).toContain("dynamodb:Query");
    expect(role).toContain("dynamodb:GetItem");
    expect(role).toContain("dynamodb:TransactWriteItems");
    expect(role).not.toContain("dynamodb:UpdateItem");
    expect(role).toContain('dynamodb:LeadingKeys: "false"');
    expect(role).toContain("chat-active");
    expect(role).toContain("chat#*");
    expect(role).toContain("chat-outbox#*");
    expect(role).toContain("index/notification-due");
    expect(role).not.toMatch(/dynamodb:(PutItem|DeleteItem|Scan|BatchWriteItem)/);
    expect(role).not.toMatch(/sqs:|secretsmanager:|ses:/);
    expect(template).toContain("FunctionName: occasionfun-co-uk-chat-idle");
    expect(template).toContain("Handler: handler.idleHandler");
    expect(template).toContain("CodeUri: chat-idle-dist/");
    expect(template).toContain("ScheduleExpression: rate(1 minute)");
    expect(template).not.toMatch(/Type:\s*Schedule\b/);
    expect(handler.slice(handler.indexOf("export async function retryHandler"))).not.toContain("idleHandler");
    expect(handler.slice(handler.indexOf("export async function retryHandler"))).not.toContain("chat-active");
    const production = renderContactTemplate(template, "prod");
    expect(production).not.toContain("ChatIdleFunction");
    expect(production).not.toContain("occasionfun-co-uk-chat-idle");
  });
});
