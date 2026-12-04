import { describe, expect, it, vi } from "vitest";
import {
  checkpointConversation,
  completeConversation,
  readChatStatus,
  sendChatMessage,
  startConversation,
} from "../src/lib/chatbot/api";
import { chatbotApiBase } from "../src/lib/chatbot/endpoint";
import { applyServerMessages, localVisitorMessage, withPersist } from "../src/lib/chatbot/local-transcript";
import { INITIAL_CHOICES, quickRepliesFor } from "../src/lib/chatbot/prompts";
import { composeEnquiryReply } from "../src/lib/chatbot/respond";
import { serviceKnowledge } from "../src/lib/chatbot/knowledge";

describe("visitor quick replies", () => {
  it("starts with the four approved choices", () => {
    expect(quickRepliesFor([]).map((reply) => reply.label)).toEqual([
      "Explore our services",
      "Discuss a project",
      "Public sector and tenders",
      "Something else",
    ]);
  });

  it("shows published service titles after the services choice", () => {
    const replies = quickRepliesFor([INITIAL_CHOICES[0]!.message]);
    expect(replies.map((reply) => reply.label)).toEqual(serviceKnowledge().map((item) => item.title));
  });

  it("shows tender, project and other follow-ups from approved questions", () => {
    expect(quickRepliesFor([INITIAL_CHOICES[1]!.message]).map((reply) => reply.label)).toEqual([
      "Software and application development",
      "WordPress and web development",
      "Cloud, AWS and DevOps",
    ]);
    expect(quickRepliesFor([INITIAL_CHOICES[2]!.message]).map((reply) => reply.label)).toEqual([
      "Subcontracting",
      "Certificates",
      "Policies",
    ]);
    expect(quickRepliesFor([INITIAL_CHOICES[3]!.message]).map((reply) => reply.label)).toContain("OccasionFun and DGV");
  });

  it("answers every quick reply from the knowledge base without a price", () => {
    const messages = [
      ...INITIAL_CHOICES,
      ...quickRepliesFor([INITIAL_CHOICES[0]!.message]),
      ...quickRepliesFor([INITIAL_CHOICES[1]!.message]),
      ...quickRepliesFor([INITIAL_CHOICES[2]!.message]),
      ...quickRepliesFor([INITIAL_CHOICES[3]!.message]),
    ];
    for (const reply of messages) {
      const text = composeEnquiryReply([], reply.message).text;
      expect(text.length).toBeGreaterThan(20);
      expect(text).not.toMatch(/£\s?\d/);
    }
  });
});

describe("local transcript states", () => {
  it("keeps a visitor message local until the server confirms that same message", () => {
    const local = localVisitorMessage("We need a website.", "client-1", "2026-11-29T12:01:00.000Z");
    expect(local.persist).toBe("local");
    const syncing = withPersist([local], "client-1", "syncing");
    expect(syncing[0]?.persist).toBe("syncing");
    const failed = withPersist(syncing, "client-1", "failed");
    expect(applyServerMessages(failed, [{ messageId: "greet", role: "assistant", content: "Hello", createdAt: "2026-11-29T12:00:00.000Z" }])).toEqual([
      { messageId: "greet", role: "assistant", content: "Hello", createdAt: "2026-11-29T12:00:00.000Z", persist: "saved" },
      { ...local, persist: "failed" },
    ]);
    const saved = applyServerMessages(failed, [
      { messageId: "greet", role: "assistant", content: "Hello", createdAt: "2026-11-29T12:00:00.000Z" },
      { messageId: "client-1", role: "visitor", content: "We need a website.", createdAt: "2026-11-29T12:01:00.000Z" },
    ]);
    expect(saved.filter((message) => message.content === "We need a website.")).toHaveLength(1);
    expect(saved.find((message) => message.messageId === "client-1")?.persist).toBe("saved");
  });
});

describe("chat status request", () => {
  it("sends the capability token in the header and not the query string", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ conversation: { status: "ACTIVE", messages: [] } }),
    });
    vi.stubGlobal("fetch", fetchMock);
    await readChatStatus("https://demo.example.com", {
      conversationId: "11111111-1111-4111-8111-111111111111",
      token: "token-token-token-token",
    });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain("/chat/status");
    expect(url).toContain("conversationId=11111111-1111-4111-8111-111111111111");
    expect(url).not.toContain("token=");
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer token-token-token-token");
    vi.unstubAllGlobals();
  });

  it("resolves all five routes from the demo contact endpoint", async () => {
    const base = chatbotApiBase("https://0e6zpkvbkj.execute-api.eu-west-2.amazonaws.com/contact");
    expect(base).toBe("https://0e6zpkvbkj.execute-api.eu-west-2.amazonaws.com");
    const session = {
      conversationId: "11111111-1111-4111-8111-111111111111",
      token: "token-token-token-token",
    };
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        conversation: { status: "ACTIVE", conversationId: session.conversationId, messages: [] },
        token: session.token,
      }),
    });
    vi.stubGlobal("fetch", fetchMock);
    await startConversation(base, { name: "Ada", email: "ada@example.com", phone: "07000000000", companyName: "Example" });
    await sendChatMessage(base, session, "Hello", "client-1");
    await checkpointConversation(base, session);
    await completeConversation(base, session);
    await readChatStatus(base, session);
    const urls = fetchMock.mock.calls.map((call) => String(call[0]));
    expect(urls).toEqual([
      "https://0e6zpkvbkj.execute-api.eu-west-2.amazonaws.com/chat/start",
      "https://0e6zpkvbkj.execute-api.eu-west-2.amazonaws.com/chat/message",
      "https://0e6zpkvbkj.execute-api.eu-west-2.amazonaws.com/chat/checkpoint",
      "https://0e6zpkvbkj.execute-api.eu-west-2.amazonaws.com/chat/complete",
      "https://0e6zpkvbkj.execute-api.eu-west-2.amazonaws.com/chat/status?conversationId=11111111-1111-4111-8111-111111111111",
    ]);
    const statusInit = fetchMock.mock.calls[4]?.[1] as RequestInit;
    expect(new Headers(statusInit.headers).get("authorization")).toBe("Bearer token-token-token-token");
    vi.unstubAllGlobals();
  });
});
