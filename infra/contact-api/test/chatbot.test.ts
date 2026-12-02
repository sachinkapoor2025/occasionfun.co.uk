import { createHash, randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { GREETING } from "../../../src/lib/chatbot/copy";
import {
  MAX_CHAT_ITEM_BYTES,
  chatItemByteSize,
  isContactNotificationStatus,
  type ChatRecord,
} from "../../../src/lib/chatbot/types";
import { handler } from "../src/handler";
import { createDynamoChatStore } from "../src/chatbot-dynamo";
import { transcriptText } from "../../../src/lib/chatbot/transcript";
import { createMemoryChatStore, handleChat, type ChatStore } from "../src/chatbot";
import { expiresAtEpoch, type ContactHttpEvent } from "../src/process-enquiry";

const NOW = new Date("2026-11-29T12:00:00.000Z");

function event(path: string, body: unknown, method = "POST"): ContactHttpEvent {
  return {
    rawPath: path,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    requestContext: { http: { method, path } },
  };
}

function statusEvent(conversationId: string, token: string, queryToken?: string): ContactHttpEvent {
  return {
    rawPath: "/chat/status",
    headers: token ? { authorization: `Bearer ${token}` } : {},
    queryStringParameters: { conversationId, ...(queryToken ? { token: queryToken } : {}) },
    requestContext: { http: { method: "GET", path: "/chat/status" } },
  };
}

function deps(store: ChatStore, now = NOW, extras: Record<string, unknown> = {}) {
  return {
    store,
    now: () => now,
    chatbotEnabled: true,
    emailDeliveryEnabled: false,
    ...extras,
  };
}

async function bodyOf(result: { body: string }) {
  return JSON.parse(result.body) as {
    ok: boolean;
    error?: string;
    errors?: Record<string, string>;
    token?: string;
    conversation?: {
      conversationId: string;
      status: string;
      emailDeliveryStatus: string;
      companyName: string | null;
      lastMessageAt: string;
      messages: Array<{ role: string; content: string }>;
    };
  };
}

describe("chatbot HTTP API", () => {
  it("stores a visitor, an optional company, both sides of the conversation, and the deadline", async () => {
    const store = createMemoryChatStore();
    const created = await handleChat(
      event("/chat/start", {
        name: "Ada Lovelace",
        email: "Ada@Example.com",
        phone: "+44 7700 900123",
        companyName: "Analytical Engines",
      }),
      deps(store),
    );
    expect(created.statusCode).toBe(201);
    const createdBody = await bodyOf(created);
    const saved = await store.read(createdBody.conversation!.conversationId);
    expect(saved?.email).toBe("ada@example.com");
    expect(saved?.companyName).toBe("Analytical Engines");
    expect(saved?.notificationStatus).toBe("chat-active");
    expect(isContactNotificationStatus(saved?.notificationStatus ?? "")).toBe(false);
    expect(saved?.tokenHash).toBe(
      createHash("sha256").update(createdBody.token ?? "").digest("hex"),
    );
    expect(saved?.tokenHash).not.toBe(createdBody.token);
    expect(JSON.stringify(createdBody)).not.toContain(saved?.tokenHash ?? "");
    expect(createdBody.conversation).not.toHaveProperty("tokenHash");
    expect(createdBody.conversation).not.toHaveProperty("expiresAt");
    expect(createdBody.conversation).not.toHaveProperty("activityVersion");
    expect(saved?.expiresAt).toBe(expiresAtEpoch(NOW));
    expect(saved?.lastActivityAt).toBeNull();
    expect(saved?.activityVersion).toBe(0);
    expect(saved?.notificationDueAt).toBe("2026-11-29T12:05:00.000Z");
    expect(createdBody.conversation?.messages[0]?.content).toBe(GREETING);

    const messaged = await handleChat(
      event("/chat/message", {
        conversationId: createdBody.conversation!.conversationId,
        token: createdBody.token,
        clientMessageId: randomUUID(),
        message: "We are looking for a company to develop an application.",
      }),
      deps(store, new Date("2026-11-29T12:01:00.000Z")),
    );
    const messagedBody = await bodyOf(messaged);
    expect(messagedBody.conversation?.messages.map((message) => message.role)).toEqual(["assistant", "visitor", "assistant"]);
    expect(messagedBody.conversation?.lastMessageAt).toBe("2026-11-29T12:01:00.000Z");
    const afterMessage = await store.read(createdBody.conversation!.conversationId);
    expect(afterMessage?.lastActivityAt).toBe("2026-11-29T12:01:00.000Z");
    expect(afterMessage?.activityVersion).toBe(1);
    expect(afterMessage?.expiresAt).toBe(saved?.expiresAt);
    expect(afterMessage?.notificationDueAt).toBe("2026-11-29T12:06:00.000Z");
    expect(messagedBody.conversation?.messages[2]?.content).toContain("achieve");

    const again = await handleChat(
      event("/chat/message", {
        conversationId: createdBody.conversation!.conversationId,
        token: createdBody.token,
        clientMessageId: randomUUID(),
        message: "It should let residents book a community hall.",
      }),
      deps(store, new Date("2026-11-29T12:02:00.000Z")),
    );
    const againBody = await bodyOf(again);
    expect(againBody.conversation?.messages[2]?.content).toContain("achieve");
    expect(againBody.conversation?.messages.at(-1)?.content).not.toBe(GREETING);
  });

  it("rejects missing and invalid visitor details", async () => {
    const store = createMemoryChatStore();
    const missingName = await bodyOf(await handleChat(event("/chat/start", { name: "", email: "ada@example.com", phone: "+44 7700 900123", companyName: "" }), deps(store)));
    expect(missingName.errors?.name).toBeTruthy();
    const badEmail = await bodyOf(await handleChat(event("/chat/start", { name: "Ada Lovelace", email: "nope", phone: "+44 7700 900123", companyName: "" }), deps(store)));
    expect(badEmail.errors?.email).toBeTruthy();
    const missingPhone = await bodyOf(await handleChat(event("/chat/start", { name: "Ada Lovelace", email: "ada@example.com", phone: "", companyName: "" }), deps(store)));
    expect(missingPhone.errors?.phone).toBeTruthy();
  });

  it("hides conversations from a guessed id and stays disabled when the flag is off", async () => {
    const store = createMemoryChatStore();
    const created = await bodyOf(await handleChat(event("/chat/start", { name: "Ada Lovelace", email: "ada@example.com", phone: "07700900123", companyName: "" }), deps(store)));
    const guessed = await handleChat(
      statusEvent(created.conversation!.conversationId, "not-the-real-token-value"),
      deps(store),
    );
    expect(guessed.statusCode).toBe(404);
    const fromQuery = await handleChat(
      statusEvent(created.conversation!.conversationId, "", created.token),
      deps(store),
    );
    expect(fromQuery.statusCode).toBe(404);
    const disabled = await handleChat(event("/chat/start", {}), deps(store, NOW, { chatbotEnabled: false }));
    expect(disabled.statusCode).toBe(404);
    const legacy = await handleChat(event("/chat/conversations", { name: "Ada Lovelace" }), deps(store));
    expect(legacy.statusCode).toBe(404);
  });

  it("checkpoints inactivity without moving the deadline and does not let a reply extend it", async () => {
    const store = createMemoryChatStore();
    const created = await bodyOf(await handleChat(event("/chat/start", { name: "Ada Lovelace", email: "ada@example.com", phone: "07700900123", companyName: "" }), deps(store)));
    const auth = { conversationId: created.conversation!.conversationId, token: created.token };
    let clockReads = 0;
    const visitorAt = new Date("2026-11-29T12:01:00.000Z");
    const messaged = await handleChat(
      event("/chat/message", { ...auth, clientMessageId: randomUUID(), message: "We need a website." }),
      {
        ...deps(store),
        now: () => new Date(visitorAt.getTime() + clockReads++ * 60_000),
        compose: async () => "The team can discuss a website enquiry.",
      },
    );
    expect(messaged.statusCode).toBe(200);
    const afterReply = await store.read(auth.conversationId);
    expect(afterReply?.notificationDueAt).toBe("2026-11-29T12:06:00.000Z");
    expect(afterReply?.messages.at(-1)?.role).toBe("assistant");
    const early = await bodyOf(await handleChat(event("/chat/checkpoint", auth), deps(store, new Date("2026-11-29T12:04:00.000Z"))));
    expect(early.conversation?.status).toBe("ACTIVE");
    expect((await store.read(auth.conversationId))?.notificationDueAt).toBe("2026-11-29T12:06:00.000Z");
    const due = await bodyOf(await handleChat(event("/chat/checkpoint", auth), deps(store, new Date("2026-11-29T12:06:00.000Z"))));
    expect(due.conversation?.status).toBe("COMPLETED");
    expect(due.conversation?.messages.some((message) => message.content === "We need a website.")).toBe(true);
    const status = await bodyOf(await handleChat(statusEvent(auth.conversationId, created.token!), deps(store, new Date("2026-11-29T12:07:00.000Z"))));
    expect(status.conversation?.status).toBe("COMPLETED");
    const again = await handleChat(
      event("/chat/message", { ...auth, clientMessageId: randomUUID(), message: "Another question" }),
      deps(store, new Date("2026-11-29T12:08:00.000Z")),
    );
    expect(again.statusCode).toBe(409);
  });

  it("ends manually, keeps a failed transcript, and does not email twice", async () => {
    const store = createMemoryChatStore();
    const created = await bodyOf(await handleChat(event("/chat/start", { name: "Ada Lovelace", email: "ada@example.com", phone: "07700900123", companyName: "Analytical Engines" }), deps(store)));
    const auth = { conversationId: created.conversation!.conversationId, token: created.token };
    await handleChat(event("/chat/message", { ...auth, clientMessageId: randomUUID(), message: "Please review a tender for a booking system." }), deps(store, new Date("2026-11-29T12:01:00.000Z")));
    const sendMail = vi.fn(async () => undefined);
    const ended = await bodyOf(
      await handleChat(event("/chat/complete", auth), deps(store, new Date("2026-11-29T12:02:00.000Z"), { emailDeliveryEnabled: true, sendMail })),
    );
    expect(ended.conversation?.status).toBe("COMPLETED");
    expect(sendMail).not.toHaveBeenCalled();
    const saved = await store.read(created.conversation!.conversationId);
    expect(transcriptText(saved!).includes("tender")).toBe(true);
    expect(saved?.messages.length).toBeGreaterThan(1);
    expect(store.outboxRecords()).toHaveLength(1);
    expect(store.outboxRecords()[0]?.closureGeneration).toBe(saved?.closureGeneration);
    expect(saved).not.toHaveProperty("visitorId");
    await handleChat(event("/chat/complete", auth), deps(store, new Date("2026-11-29T12:03:00.000Z"), { emailDeliveryEnabled: true, sendMail }));
    expect(sendMail).not.toHaveBeenCalled();
    expect(store.outboxRecords()).toHaveLength(1);
    expect((await store.read(created.conversation!.conversationId))?.messages.length).toBe(saved?.messages.length);
  });

  it("stores one copy of a repeated message and rejects the 41st visitor message", async () => {
    const store = createMemoryChatStore();
    const created = await bodyOf(await handleChat(event("/chat/start", { name: "Ada Lovelace", email: "ada@example.com", phone: "07700900123", companyName: "" }), deps(store)));
    const auth = { conversationId: created.conversation!.conversationId, token: created.token };
    const clientMessageId = randomUUID();
    const firstAt = new Date("2026-11-29T12:01:00.000Z");
    const first = await handleChat(
      event("/chat/message", { ...auth, clientMessageId, message: "We need a website." }),
      deps(store, firstAt),
    );
    expect(first.statusCode).toBe(200);
    const repeat = await handleChat(
      event("/chat/message", { ...auth, clientMessageId, message: "We need a website." }),
      deps(store, new Date("2026-11-29T12:01:02.000Z")),
    );
    expect(repeat.statusCode).toBe(200);
    expect((await store.read(auth.conversationId))?.visitorMessageCount).toBe(1);

    for (let index = 1; index < 40; index += 1) {
      const result = await handleChat(
        event("/chat/message", { ...auth, clientMessageId: randomUUID(), message: `Question ${index}` }),
        deps(store, new Date(firstAt.getTime() + index * 2_000)),
      );
      expect(result.statusCode).toBe(200);
    }
    const limited = await handleChat(
      event("/chat/message", { ...auth, clientMessageId: randomUUID(), message: "One more question" }),
      deps(store, new Date(firstAt.getTime() + 40 * 2_000)),
    );
    expect(limited.statusCode).toBe(409);
    expect((await bodyOf(limited)).error).toBe("limit_reached");
    expect((await store.read(auth.conversationId))?.visitorMessageCount).toBe(40);
  });

  it("rejects a message longer than 2,000 characters", async () => {
    const store = createMemoryChatStore();
    const created = await bodyOf(await handleChat(event("/chat/start", { name: "Ada Lovelace", email: "ada@example.com", phone: "07700900123", companyName: "" }), deps(store)));
    const auth = { conversationId: created.conversation!.conversationId, token: created.token };
    const accepted = await handleChat(
      event("/chat/message", { ...auth, clientMessageId: randomUUID(), message: "a".repeat(2000) }),
      deps(store, new Date("2026-11-29T12:01:00.000Z")),
    );
    expect(accepted.statusCode).toBe(200);
    const rejected = await handleChat(
      event("/chat/message", { ...auth, clientMessageId: randomUUID(), message: "a".repeat(2001) }),
      deps(store, new Date("2026-11-29T12:01:02.000Z")),
    );
    expect(rejected.statusCode).toBe(400);
    expect((await bodyOf(rejected)).error).toBe("invalid_message");
  });

  it("keeps a disabled chat route away from contact processing", async () => {
    const previous = process.env.CHATBOT_ENABLED;
    delete process.env.CHATBOT_ENABLED;
    try {
      const result = await handler({
        rawPath: "/chat/start",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Ada Lovelace", email: "ada@example.com", phone: "07700900123", companyName: "" }),
        requestContext: { http: { method: "POST", path: "/chat/start" } },
      });
      expect(result.statusCode).toBe(404);
      expect(JSON.parse(result.body).error).toBe("not_found");
    } finally {
      if (previous === undefined) delete process.env.CHATBOT_ENABLED;
      else process.env.CHATBOT_ENABLED = previous;
    }
  });

  it("keeps one completion when the request is repeated or arrives twice together", async () => {
    const store = createMemoryChatStore();
    const created = await bodyOf(await handleChat(event("/chat/start", visitor()), deps(store)));
    const auth = { conversationId: created.conversation!.conversationId, token: created.token };
    const first = await handleChat(event("/chat/complete", auth), deps(store, new Date("2026-11-29T12:01:00.000Z")));
    expect(first.statusCode).toBe(200);
    const saved = await store.read(auth.conversationId);
    const second = await handleChat(event("/chat/complete", auth), deps(store, new Date("2026-11-29T12:10:00.000Z")));
    expect(second.statusCode).toBe(200);
    expect(await store.read(auth.conversationId)).toEqual(saved);
    expect(saved?.closureGeneration).toBe(1);
    expect(saved?.notificationStatus).toBe("chat-email-pending");

    const concurrent = createMemoryChatStore();
    const started = await bodyOf(await handleChat(event("/chat/start", visitor()), deps(concurrent)));
    const concurrentAuth = { conversationId: started.conversation!.conversationId, token: started.token };
    let entered = 0;
    let updates = 0;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const inner = concurrent.completeWithOutbox.bind(concurrent);
    concurrent.completeWithOutbox = async (...args) => {
      entered += 1;
      if (entered === 1) await gate;
      else release();
      const result = await inner(...args);
      if (result === "updated") updates += 1;
      return result;
    };
    const when = new Date("2026-11-29T12:02:00.000Z");
    const [left, right] = await Promise.all([
      handleChat(event("/chat/complete", concurrentAuth), deps(concurrent, when)),
      handleChat(event("/chat/complete", concurrentAuth), deps(concurrent, when)),
    ]);
    expect(left.statusCode).toBe(200);
    expect(right.statusCode).toBe(200);
    const once = await concurrent.read(concurrentAuth.conversationId);
    expect(once?.notificationStatus).toBe("chat-email-pending");
    expect(once?.closureGeneration).toBe(1);
    expect(once?.activityVersion).toBe(0);
    expect(updates).toBe(1);
    expect(concurrent.outboxRecords()).toHaveLength(1);
  });

  it("moves the deadline only for a visitor message and ignores a late checkpoint", async () => {
    const store = createMemoryChatStore();
    const created = await bodyOf(await handleChat(event("/chat/start", visitor()), deps(store)));
    const auth = { conversationId: created.conversation!.conversationId, token: created.token };
    const opened = await store.read(auth.conversationId);
    expect(opened?.lastActivityAt).toBeNull();
    expect(opened?.activityVersion).toBe(0);

    let clockReads = 0;
    const visitorAt = new Date("2026-11-29T12:01:00.000Z");
    const messaged = await handleChat(
      event("/chat/message", { ...auth, clientMessageId: randomUUID(), message: "We need a website." }),
      {
        ...deps(store),
        now: () => new Date(visitorAt.getTime() + clockReads++ * 60_000),
        compose: async () => "The team can discuss a website enquiry.",
      },
    );
    expect(messaged.statusCode).toBe(200);
    const active = await store.read(auth.conversationId);
    expect(active?.lastActivityAt).toBe("2026-11-29T12:01:00.000Z");
    expect(active?.activityVersion).toBe(1);
    expect(active?.notificationDueAt).toBe("2026-11-29T12:06:00.000Z");
    expect(active?.messages.at(-1)?.role).toBe("assistant");

    const early = await handleChat(event("/chat/checkpoint", auth), deps(store, new Date("2026-11-29T12:05:00.000Z")));
    expect(early.statusCode).toBe(200);
    expect(await store.read(auth.conversationId)).toEqual(active);

    const due = await handleChat(event("/chat/checkpoint", auth), deps(store, new Date("2026-11-29T12:06:00.000Z")));
    expect((await bodyOf(due)).conversation?.status).toBe("COMPLETED");
    const closed = await store.read(auth.conversationId);
    expect(closed?.notificationStatus).toBe("chat-email-pending");
    expect(closed?.notificationDueAt).toBe("2026-11-29T12:06:00.000Z");
    expect(closed?.lastActivityAt).toBe("2026-11-29T12:01:00.000Z");
    expect(closed?.activityVersion).toBe(1);
    expect(closed?.messages).toEqual(active?.messages);

    const late = await handleChat(event("/chat/checkpoint", auth), deps(store, new Date("2026-11-29T12:20:00.000Z")));
    expect(late.statusCode).toBe(200);
    expect((await bodyOf(late)).conversation?.status).toBe("COMPLETED");
    expect(await store.read(auth.conversationId)).toEqual(closed);

    const afterClose = await handleChat(
      event("/chat/message", { ...auth, clientMessageId: randomUUID(), message: "Another question" }),
      deps(store, new Date("2026-11-29T12:21:00.000Z")),
    );
    expect(afterClose.statusCode).toBe(409);
    expect((await bodyOf(afterClose)).error).toBe("closed");
    expect(await store.read(auth.conversationId)).toEqual(closed);
  });

  it("rejects an addition that would pass the transcript ceiling and keeps the stored messages", async () => {
    const store = createMemoryChatStore();
    const created = await bodyOf(await handleChat(event("/chat/start", visitor()), deps(store)));
    const auth = { conversationId: created.conversation!.conversationId, token: created.token };
    const before = await store.read(auth.conversationId);
    const huge = await handleChat(
      event("/chat/message", { ...auth, clientMessageId: randomUUID(), message: "We need a website." }),
      deps(store, new Date("2026-11-29T12:01:00.000Z"), { compose: async () => "y".repeat(MAX_CHAT_ITEM_BYTES) }),
    );
    expect(huge.statusCode).toBe(413);
    expect((await bodyOf(huge)).error).toBe("transcript_too_large");
    expect(await store.read(auth.conversationId)).toEqual(before);

    const token = "capability-token-0123456789abcdef";
    const packed = filledConversation(createHash("sha256").update(token).digest("hex"), 0);
    const packedStore = createMemoryChatStore([packed]);
    const overflow = await handleChat(
      event("/chat/message", { ...authFor(packed, token), clientMessageId: randomUUID(), message: "Hi" }),
      deps(packedStore, new Date("2026-11-29T12:01:00.000Z"), { compose: async () => "Noted." }),
    );
    expect(overflow.statusCode).toBe(413);
    expect(await packedStore.read(packed.conversationId)).toEqual(packed);

    const room = filledConversation(createHash("sha256").update(token).digest("hex"), 8_000);
    const roomStore = createMemoryChatStore([room]);
    const accepted = await handleChat(
      event("/chat/message", { ...authFor(room, token), clientMessageId: randomUUID(), message: "Hi" }),
      deps(roomStore, new Date("2026-11-29T12:01:00.000Z"), { compose: async () => "Noted." }),
    );
    expect(accepted.statusCode).toBe(200);
    const saved = await roomStore.read(room.conversationId);
    expect(saved?.messages[0]?.content).toBe(room.messages[0]?.content);
    expect(saved?.messages).toHaveLength(3);
    expect(chatItemByteSize(saved!)).toBeLessThanOrEqual(MAX_CHAT_ITEM_BYTES);
    expect(saved?.visitorMessageCount).toBe(1);
  });
});

const VISITOR = {
  name: "Ada Lovelace",
  email: "ada@example.com",
  phone: "07700900123",
  companyName: "",
};

function visitor() {
  return VISITOR;
}

function authFor(record: ChatRecord, token: string) {
  return { conversationId: record.conversationId, token };
}

function filledConversation(tokenHash: string, slack: number): ChatRecord {
  const conversationId = slack === 0
    ? "33333333-3333-4333-8333-333333333333"
    : "44444444-4444-4444-8444-444444444444";
  const blank: ChatRecord = {
    conversationId,
    tokenHash,
    name: "Ada Lovelace",
    email: "ada@example.com",
    phone: "07700900123",
    companyName: null,
    notificationStatus: "chat-active",
    notificationDueAt: "2026-11-29T12:05:00.000Z",
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
    lastMessageAt: NOW.toISOString(),
    lastActivityAt: null,
    activityVersion: 0,
    expiresAt: 1_800_000_000,
    closedAt: null,
    reopenedAt: null,
    closureReason: null,
    closureGeneration: 0,
    emailedGeneration: 0,
    emailAttemptCount: 0,
    messages: [{ messageId: "m1", role: "assistant", content: "", createdAt: NOW.toISOString(), sequence: 1 }],
    visitorMessageCount: 0,
  };
  let low = 0;
  let high = MAX_CHAT_ITEM_BYTES;
  let best = 0;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const size = chatItemByteSize({
      ...blank,
      messages: [{ ...blank.messages[0]!, content: "x".repeat(mid) }],
    });
    if (size <= MAX_CHAT_ITEM_BYTES - slack) {
      best = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return {
    ...blank,
    messages: [{ ...blank.messages[0]!, content: "x".repeat(best) }],
  };
}

describe("chatbot dynamo persistence", () => {
  it("stores a chat key and ttl, and refuses a contact status or an oversized update", async () => {
    const commands: Array<{ name: string; input: Record<string, unknown> }> = [];
    let appends = 0;
    const client = {
      async send(command: { constructor: { name: string }; input: Record<string, unknown> }) {
        commands.push({ name: command.constructor.name, input: command.input });
        const condition = String(command.input.ConditionExpression ?? "");
        if (condition.includes("activityVersion = :expectedVersion")) {
          appends += 1;
          if (appends > 1) {
            const error = new Error("Item size has exceeded the maximum allowed size");
            error.name = "ValidationException";
            throw error;
          }
        }
        return { Items: [] };
      },
    };
    const store = createDynamoChatStore("occasionfun-co-uk-leads", client as never);
    const conversationId = "55555555-5555-4555-8555-555555555555";
    const record = filledConversation(createHash("sha256").update("capability-token-0123456789abcdef").digest("hex"), 8_000);
    const stored: ChatRecord = { ...record, conversationId, expiresAt: expiresAtEpoch(NOW) };
    expect(await store.insert(stored)).toBe("created");
    const put = commands[0]?.input;
    expect(put?.ConditionExpression).toBe("attribute_not_exists(idempotencyKey)");
    expect((put?.Item as ChatRecord & { idempotencyKey: string }).idempotencyKey).toBe(`chat#${conversationId}`);
    expect((put?.Item as ChatRecord).expiresAt).toBe(expiresAtEpoch(NOW));
    expect((put?.Item as ChatRecord).notificationStatus).toBe("chat-active");
    expect((put?.Item as { recordType?: string }).recordType).toBe("chat");

    expect(await store.insert({ ...stored, notificationStatus: "pending" })).toBe("rejected");
    expect(commands).toHaveLength(1);

    expect(
      await store.applyPatch(conversationId, "chat-active", {
        notificationStatus: "sent",
        notificationDueAt: NOW.toISOString(),
      }),
    ).toBe("conflict");
    expect(commands).toHaveLength(1);

    const closed = await store.applyPatch(
      conversationId,
      "chat-active",
      {
        notificationStatus: "chat-email-pending",
        notificationDueAt: "2026-11-29T12:06:00.000Z",
        closedAt: "2026-11-29T12:06:00.000Z",
        updatedAt: "2026-11-29T12:06:00.000Z",
        closureReason: "INACTIVITY",
        closureGeneration: 1,
      },
      { dueBefore: "2026-11-29T12:06:00.000Z", expectedClosureGeneration: 0, expectedActivityVersion: 0 },
    );
    expect(closed).toBe("updated");
    const update = commands[1]?.input;
    expect(String(update?.ConditionExpression)).toContain("#status = :expected");
    expect(String(update?.ConditionExpression)).toContain("closureGeneration = :generation");
    expect(String(update?.ConditionExpression)).toContain("activityVersion = :activityVersion");
    expect(String(update?.ConditionExpression)).toContain("notificationDueAt <= :dueBefore");
    expect((update?.ExpressionAttributeValues as Record<string, unknown>)[":expected"]).toBe("chat-active");
    expect(String(update?.UpdateExpression)).not.toContain("lastActivityAt");

    const appended = await store.appendMessages(
      conversationId,
      stored.tokenHash,
      [{ messageId: randomUUID(), role: "visitor", content: "Hi", createdAt: NOW.toISOString(), sequence: 2 }],
      {
        lastMessageAt: NOW.toISOString(),
        lastActivityAt: NOW.toISOString(),
        notificationDueAt: "2026-11-29T12:05:00.000Z",
        updatedAt: NOW.toISOString(),
        visitorMessageCount: 1,
        activityVersion: 1,
        expectedActivityVersion: 0,
      },
    );
    expect(appended).toBe("updated");
    const messageUpdate = commands[2]?.input;
    expect(String(messageUpdate?.ConditionExpression)).toBe(
      "notificationStatus = :active AND tokenHash = :token AND activityVersion = :expectedVersion",
    );
    expect(String(messageUpdate?.UpdateExpression)).toContain("lastActivityAt = :activity");
    expect((messageUpdate?.ExpressionAttributeValues as Record<string, unknown>)[":active"]).toBe("chat-active");

    const overflow = await store.appendMessages(
      conversationId,
      stored.tokenHash,
      [{ messageId: randomUUID(), role: "visitor", content: "Hi", createdAt: NOW.toISOString(), sequence: 2 }],
      {
        lastMessageAt: NOW.toISOString(),
        lastActivityAt: NOW.toISOString(),
        notificationDueAt: "2026-11-29T12:05:00.000Z",
        updatedAt: NOW.toISOString(),
        visitorMessageCount: 1,
        activityVersion: 1,
        expectedActivityVersion: 0,
      },
    );
    expect(overflow).toBe("too_large");
  });

  it("stores a validated enquiry once, rejects an unknown service, and keeps the transcript", async () => {
    const store = createMemoryChatStore();
    const created = await bodyOf(
      await handleChat(
        event("/chat/start", { name: "Ada Lovelace", email: "ada@example.com", phone: "07700900123", companyName: "Analytical Engines" }),
        deps(store),
      ),
    );
    const auth = { conversationId: created.conversation!.conversationId, token: created.token };
    const before = await store.read(auth.conversationId);
    const rejected = await handleChat(
      event("/chat/complete", {
        ...auth,
        enquiry: { selectedServices: ["not-a-service"], requirementDescription: "A custom build", customRequirement: "", followUps: [] },
      }),
      deps(store, new Date("2026-11-29T12:02:00.000Z")),
    );
    expect(rejected.statusCode).toBe(400);
    expect((await store.read(auth.conversationId))?.notificationStatus).toBe("chat-active");
    expect(store.outboxRecords()).toHaveLength(0);
    const associated = await handleChat(
      event("/chat/complete", {
        ...auth,
        visitorId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        enquiry: { selectedServices: ["cloud-aws-devops"], requirementDescription: "Move hosting", customRequirement: "", followUps: [] },
      }),
      deps(store, new Date("2026-11-29T12:02:00.000Z")),
    );
    expect(associated.statusCode).toBe(400);
    const ended = await handleChat(
      event("/chat/complete", {
        ...auth,
        enquiry: {
          selectedServices: ["cloud-aws-devops", "ai-solutions"],
          requirementDescription: "Move hosting and add an assistant",
          customRequirement: "Also a process the catalogue does not name",
          followUps: [{ serviceSlug: "cloud-aws-devops", question: "Current hosting?", answer: "A single account" }],
        },
      }),
      deps(store, new Date("2026-11-29T12:03:00.000Z")),
    );
    expect(ended.statusCode).toBe(200);
    const saved = await store.read(auth.conversationId);
    expect(saved?.enquiry?.selectedServices).toEqual([
      { slug: "cloud-aws-devops", title: "Cloud, AWS and DevOps" },
      { slug: "ai-solutions", title: "AI and intelligent solutions" },
    ]);
    expect(saved?.enquiry?.requirementDescription).toBe("Move hosting and add an assistant");
    expect(saved?.messages).toEqual(before?.messages);
    expect(saved?.expiresAt).toBe(before?.expiresAt);
    expect(saved).not.toHaveProperty("visitorId");
    expect(store.outboxRecords()).toHaveLength(1);
    const repeat = await handleChat(
      event("/chat/complete", {
        ...auth,
        enquiry: {
          selectedServices: ["wordpress-web"],
          requirementDescription: "A second submission",
          customRequirement: "",
          followUps: [],
        },
      }),
      deps(store, new Date("2026-11-29T12:04:00.000Z")),
    );
    expect(repeat.statusCode).toBe(200);
    expect((await store.read(auth.conversationId))?.enquiry?.selectedServices[0]?.slug).toBe("cloud-aws-devops");
    expect(store.outboxRecords()).toHaveLength(1);
    const text = transcriptText(saved!);
    expect(text).toContain("Cloud, AWS and DevOps (cloud-aws-devops)");
    expect(text).toContain("Also a process the catalogue does not name");
  });

  it("interprets a published service for an authorised conversation and leaves the record unchanged", async () => {
    const store = createMemoryChatStore();
    const created = await bodyOf(
      await handleChat(
        event("/chat/start", { name: "Ada Lovelace", email: "ada@example.com", phone: "07700900123", companyName: "" }),
        deps(store),
      ),
    );
    const auth = { conversationId: created.conversation!.conversationId, token: created.token };
    const before = await store.read(auth.conversationId);
    const missingToken = await handleChat(
      event("/chat/interpret", { conversationId: auth.conversationId, description: "We need an AWS migration" }),
      deps(store),
    );
    expect(missingToken.statusCode).toBe(404);
    const wrongToken = await handleChat(
      event("/chat/interpret", { ...auth, token: "not-the-conversation-token", description: "We need an AWS migration" }),
      deps(store),
    );
    expect(wrongToken.statusCode).toBe(404);
    const empty = await handleChat(event("/chat/interpret", { ...auth, description: "   " }), deps(store));
    expect(empty.statusCode).toBe(400);
    const oversized = await handleChat(event("/chat/interpret", { ...auth, description: "a".repeat(2001) }), deps(store));
    expect(oversized.statusCode).toBe(400);
    const associated = await handleChat(
      event("/chat/interpret", {
        ...auth,
        visitorId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        description: "We need an AWS migration",
      }),
      deps(store),
    );
    expect(associated.statusCode).toBe(400);
    const matched = await handleChat(
      event("/chat/interpret", { ...auth, description: "We need an AWS migration" }),
      deps(store),
    );
    expect(matched.statusCode).toBe(200);
    const body = JSON.parse(matched.body) as {
      ok: boolean;
      token?: string;
      interpretation: { outcome: string; services: Array<{ slug: string }>; customRequirement: string | null };
    };
    expect(body.ok).toBe(true);
    expect(body.token).toBeUndefined();
    expect(body.interpretation.outcome).toBe("matched");
    expect(body.interpretation.services.map((service) => service.slug)).toEqual(["cloud-aws-devops"]);
    expect(body.interpretation.customRequirement).toBeNull();
    expect(matched.body).not.toContain("visitorId");
    expect(matched.body).not.toContain("We need an AWS migration");
    expect(matched.body).not.toContain(created.token ?? "");
    expect(await store.read(auth.conversationId)).toEqual(before);
    expect(store.outboxRecords()).toHaveLength(0);
  });
});
