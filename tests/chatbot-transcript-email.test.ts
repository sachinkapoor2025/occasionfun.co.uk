import { describe, expect, it } from "vitest";
import { conversationDuration, transcriptHtml, transcriptSubject, transcriptText } from "../src/lib/chatbot/transcript";
import type { ChatRecord } from "../src/lib/chatbot/types";

const STARTED = "2026-12-01T09:00:00.000Z";
const COMPLETED = "2026-12-01T09:12:30.000Z";

function record(overrides: Partial<ChatRecord> = {}): ChatRecord {
  return {
    conversationId: "11111111-1111-4111-8111-111111111111",
    tokenHash: "secret-token-hash",
    name: "Ada <script>alert(1)</script>",
    email: "ada@example.com",
    phone: "+44 7700 900123",
    companyName: "Analytical & Engines",
    notificationStatus: "chat-email-pending",
    notificationDueAt: COMPLETED,
    createdAt: STARTED,
    updatedAt: COMPLETED,
    lastMessageAt: COMPLETED,
    lastActivityAt: COMPLETED,
    activityVersion: 1,
    expiresAt: 1,
    closedAt: COMPLETED,
    reopenedAt: null,
    closureReason: "MANUAL",
    closureGeneration: 1,
    emailedGeneration: 0,
    emailAttemptCount: 0,
    messages: [
      { messageId: "m1", role: "assistant", content: "Hello & welcome", createdAt: STARTED, sequence: 1 },
      {
        messageId: "m2",
        role: "visitor",
        content: "We need a <b>marquee</b>\nfor Saturday",
        createdAt: COMPLETED,
        sequence: 2,
      },
    ],
    visitorMessageCount: 1,
    ...overrides,
  };
}

describe("chatbot transcript email", () => {
  it("renders a branded HTML message and a plain-text alternative", () => {
    const saved = record();
    const mail = { subject: transcriptSubject("[DEMO]"), text: transcriptText(saved), html: transcriptHtml(saved) };
    expect(mail.subject).toBe("[DEMO] OccasionFun chatbot enquiry");
    expect(mail.html).toContain("Chatbot Enquiry Received");
    expect(mail.html).toContain("A visitor has completed a conversation on OccasionFun.");
    expect(mail.html).toContain("Visitor information");
    expect(mail.html).toContain("Conversation summary");
    expect(mail.html).toContain("Visitor requirements");
    expect(mail.html).toContain("Conversation transcript");
    expect(mail.html).toContain("OccasionFun Ltd.");
    expect(mail.html).toContain("This transcript is for the enquiry team.");
    expect(mail.html).toContain('href="mailto:ada@example.com"');
    expect(mail.html).toContain('href="tel:+447700900123"');
    expect(mail.html.match(/<p style="margin:0;font-size:15px/g)?.length).toBe(2);
    expect(mail.text).toContain("Chatbot: Hello & welcome");
    expect(mail.text).toContain("Visitor: We need a <b>marquee</b>\nfor Saturday");
    expect(mail.text).toContain("OccasionFun Ltd.");
    expect(mail.text).toContain(STARTED);
    expect(mail.text).toContain(COMPLETED);
    expect(mail.text).not.toContain("secret-token-hash");
    expect(mail.html).not.toContain("secret-token-hash");
  });

  it("escapes visitor-provided content in the HTML part", () => {
    const html = transcriptHtml(record());
    expect(html).toContain("Ada &lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("<script>");
    expect(html).toContain("Analytical &amp; Engines");
    expect(html).toContain("Hello &amp; welcome");
    expect(html).toContain("We need a &lt;b&gt;marquee&lt;/b&gt;\nfor Saturday");
  });

  it("keeps the complete transcript in the plain-text fallback", () => {
    const text = transcriptText(record());
    expect(text).toContain("Hello & welcome");
    expect(text).toContain("We need a <b>marquee</b>\nfor Saturday");
    expect(text.indexOf("Chatbot: Hello & welcome")).toBeLessThan(text.indexOf("Visitor: We need a <b>marquee</b>"));
    expect(text).toContain("Visitor ended the chat");
    expect(text).toContain(conversationDuration(record()));
  });

  it("shows a placeholder when optional visitor details are missing", () => {
    const saved = record({
      name: "   ",
      email: "",
      phone: "",
      companyName: null,
      closedAt: null,
      closureReason: null,
      messages: [],
    });
    const text = transcriptText(saved);
    const html = transcriptHtml(saved);
    expect(text.match(/Not provided/g)?.length).toBeGreaterThanOrEqual(4);
    expect(text).toContain("Not recorded");
    expect(html).toContain("Not provided");
    expect(html).not.toContain("mailto:");
    expect(html).not.toContain("tel:");
    expect(html).toContain("Not recorded");
  });
});
