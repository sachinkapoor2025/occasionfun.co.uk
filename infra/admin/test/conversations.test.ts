import { describe, expect, it, vi } from "vitest";
import { conversationStore, encodeConversationCursor, type ConversationCursor } from "../src/conversations";
import { handleAdminApi } from "../src/routes";
import { CHAT_ACTIVE, CHAT_EMAIL_SENT, chatKey } from "../../../src/lib/chatbot/types";
import { outboxKey } from "../../../src/lib/chatbot/outbox";

const ID = "33586c7d-ed62-4fa3-82c4-fd6e6fa6e66f";

function chatItem(status: string, id = ID) {
  return {
    idempotencyKey: chatKey(id),
    recordType: "chat",
    conversationId: id,
    notificationStatus: status,
    notificationDueAt: "2026-12-01T12:00:00.000Z",
    name: "Ada Lovelace",
    email: "ada@example.com",
    phone: "+44 7700 900123",
    companyName: "Analytical Engines",
    createdAt: "2026-12-01T11:00:00.000Z",
    updatedAt: "2026-12-01T12:00:00.000Z",
    closedAt: status === CHAT_ACTIVE ? null : "2026-12-01T12:00:00.000Z",
    closureReason: status === CHAT_ACTIVE ? null : "MANUAL",
    closureGeneration: status === CHAT_ACTIVE ? 0 : 1,
    visitorMessageCount: 1,
    messages: [
      { messageId: "m1", role: "visitor", content: "We need a website.", createdAt: "2026-12-01T11:05:00.000Z", sequence: 1 },
    ],
  };
}

function adminEvent(routeKey: string, extra: Record<string, unknown> = {}) {
  return {
    routeKey,
    requestContext: { requestId: "req-chat", authorizer: { lambda: { hasAdmin: "true" } } },
    ...extra,
  };
}

function configured() {
  vi.stubEnv("ENVIRONMENT", "demo");
  vi.stubEnv("COGNITO_REGION", "eu-west-2");
  vi.stubEnv("COGNITO_USER_POOL_ID", "eu-west-2_demoPool");
  vi.stubEnv("COGNITO_CLIENT_ID", "democlient");
}

describe("chatbot conversation admin routes", () => {
  it("rejects a caller who is not in the admin group", async () => {
    configured();
    const denied = await handleAdminApi({
      routeKey: "GET /conversations",
      requestContext: { requestId: "req-chat", authorizer: { lambda: { hasAdmin: "false" } } },
    });
    expect(denied.statusCode).toBe(403);
    const missing = await handleAdminApi({ routeKey: "GET /conversations", requestContext: { requestId: "req-chat" } });
    expect(missing.statusCode).toBe(401);
  });

  it("lists a completed conversation and pages within one status", async () => {
    configured();
    const seen: unknown[] = [];
    const store = conversationStore("leads", {
      async query(input) {
        seen.push(input);
        return {
          Items: [chatItem(CHAT_EMAIL_SENT)],
          LastEvaluatedKey: {
            notificationStatus: CHAT_EMAIL_SENT,
            notificationDueAt: "2026-12-01T12:00:00.000Z",
            idempotencyKey: chatKey(ID),
          },
        };
      },
      async get() {
        return { Item: undefined };
      },
    });
    const result = await handleAdminApi(adminEvent("GET /conversations", { queryStringParameters: { status: "sent", limit: "1" } }), undefined, undefined, undefined, store);
    expect(result.statusCode).toBe(200);
    const body = JSON.parse(result.body) as { items: Array<Record<string, unknown>>; cursor: string };
    expect(body.items).toHaveLength(1);
    expect(body.items[0].conversationId).toBe(ID);
    expect(body.items[0].notificationStatus).toBe("SENT");
    expect(body.items[0].status).toBe("COMPLETED");
    expect(body.items[0]).not.toHaveProperty("messages");
    expect(body.items[0]).not.toHaveProperty("tokenHash");
    expect(body.cursor).toEqual(expect.any(String));
    expect(seen[0]).toMatchObject({ IndexName: "notification-due", ExpressionAttributeValues: { ":status": CHAT_EMAIL_SENT } });

    const next = await handleAdminApi(
      adminEvent("GET /conversations", { queryStringParameters: { status: "sent", cursor: body.cursor } }),
      undefined,
      undefined,
      undefined,
      conversationStore("leads", {
        async query(input) {
          const start = input.ExclusiveStartKey as { idempotencyKey?: string };
          expect(start.idempotencyKey).toBe(chatKey(ID));
          return { Items: [] };
        },
        async get() {
          return { Item: undefined };
        },
      }),
    );
    expect(next.statusCode).toBe(200);
    expect(JSON.parse(next.body).items).toEqual([]);
  });

  it("returns the transcript and outbox status to an admin", async () => {
    configured();
    const result = await handleAdminApi(
      adminEvent("GET /conversations/{conversationId}", { pathParameters: { conversationId: ID } }),
      undefined,
      undefined,
      undefined,
      conversationStore("leads", {
        async query() {
          return { Items: [] };
        },
        async get(input) {
          const key = (input.Key as { idempotencyKey: string }).idempotencyKey;
          if (key === chatKey(ID)) return { Item: chatItem(CHAT_EMAIL_SENT) };
          if (key === outboxKey(ID, 1)) {
            return { Item: { recordType: "chat-outbox", notificationStatus: "chat-outbox-published" } };
          }
          return { Item: undefined };
        },
      }),
    );
    expect(result.statusCode).toBe(200);
    const body = JSON.parse(result.body) as { conversation: { messages: unknown[]; outboxStatus: string; tokenHash?: string } };
    expect(body.conversation.messages).toHaveLength(1);
    expect(body.conversation.outboxStatus).toBe("chat-outbox-published");
    expect(body.conversation.tokenHash).toBeUndefined();
    expect(JSON.stringify(body)).not.toContain("tokenHash");
  });

  it("filters by the conversation start date and rejects a bad cursor", async () => {
    configured();
    const queries: Array<Record<string, unknown>> = [];
    const store = conversationStore("leads", {
      async query(input) {
        queries.push(input);
        return { Items: [chatItem(CHAT_ACTIVE, "11111111-1111-4111-8111-111111111111")] };
      },
      async get() {
        return { Item: undefined };
      },
    });
    const listed = await handleAdminApi(
      adminEvent("GET /conversations", { queryStringParameters: { status: "active", from: "2026-12-01", to: "2026-12-01" } }),
      undefined,
      undefined,
      undefined,
      store,
    );
    expect(listed.statusCode).toBe(200);
    expect(queries[0].FilterExpression).toContain("#created BETWEEN");
    const bad = await handleAdminApi(
      adminEvent("GET /conversations", { queryStringParameters: { status: "active", cursor: "not-a-cursor" } }),
      undefined,
      undefined,
      undefined,
      store,
    );
    expect(bad.statusCode).toBe(400);
    const cursor = encodeConversationCursor({
      partitions: { [CHAT_ACTIVE]: "end" },
    } as ConversationCursor);
    expect(cursor).toEqual(expect.any(String));
  });
});
