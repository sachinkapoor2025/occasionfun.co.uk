/**
 * @vitest-environment jsdom
 */
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EnquiryChat } from "../src/components/chat/EnquiryChat";
import { CHAT_SESSION_KEY } from "../src/lib/chatbot/endpoint";
import { resetSessionCache } from "../src/lib/chatbot/session";

afterEach(() => {
  cleanup();
  localStorage.clear();
  resetSessionCache();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function openChat() {
  render(<EnquiryChat />);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /ask occasionfun/i }));
}

describe("enquiry chat panel", () => {
  it("shows the launcher and opens only when chosen", () => {
    openChat();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText(/What brings you to OccasionFun today/)).toBeInTheDocument();
  });

  it("rejects a missing name, an invalid email and a missing phone before any request", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    openChat();
    fireEvent.click(screen.getByRole("button", { name: /start conversation/i }));
    expect(screen.getByText("Please enter your full name.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Full name"), { target: { value: "Ada Lovelace" } });
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "not-an-email" } });
    fireEvent.change(screen.getByLabelText("Phone"), { target: { value: "+44 7700 900123" } });
    fireEvent.click(screen.getByRole("button", { name: /start conversation/i }));
    expect(screen.getByText("Please enter a valid email address.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "ada@example.com" } });
    fireEvent.change(screen.getByLabelText("Phone"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: /start conversation/i }));
    expect(screen.getByText("Please enter your phone number.")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps the conversation when the panel is closed and reopened", async () => {
    vi.stubEnv("NEXT_PUBLIC_CONTACT_ENDPOINT", "https://demo.example.com/contact");
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 201,
      json: async () => ({
        token: "token-token-token-token",
        conversation: {
          conversationId: "11111111-1111-4111-8111-111111111111",
          status: "ACTIVE",
          emailDeliveryStatus: "NONE",
          companyName: "Analytical Engines",
          messages: [
            {
              messageId: "greet",
              role: "assistant",
              content: "Hi! Welcome to OccasionFun. I'd love to understand what you're looking for and help you explore how our services may support your requirements. What brings you to OccasionFun today?",
              createdAt: "2026-11-29T12:00:00.000Z",
            },
          ],
        },
      }),
    });
    vi.stubGlobal("fetch", fetchMock);
    openChat();
    fireEvent.change(screen.getByLabelText("Full name"), { target: { value: "Ada Lovelace" } });
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "ada@example.com" } });
    fireEvent.change(screen.getByLabelText("Phone"), { target: { value: "+44 7700 900123" } });
    fireEvent.change(screen.getByLabelText("Company (optional)"), { target: { value: "Analytical Engines" } });
    fireEvent.click(screen.getByRole("button", { name: /start conversation/i }));
    expect(await screen.findByRole("button", { name: "Send" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /ask occasionfun/i }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(localStorage.getItem(CHAT_SESSION_KEY)).toContain("11111111-1111-4111-8111-111111111111");
  });

  it("is present on the public site chrome and absent from the admin panel branch", () => {
    const chrome = readFileSync(path.join(process.cwd(), "src/components/layout/SiteChrome.tsx"), "utf8");
    expect(chrome).toContain("<EnquiryChat />");
    expect(chrome).toContain('return path === "/admin"');
    const widget = readFileSync(path.join(process.cwd(), "src/components/chat/EnquiryChat.tsx"), "utf8");
    const api = readFileSync(path.join(process.cwd(), "src/lib/chatbot/api.ts"), "utf8");
    expect(widget).not.toMatch(/SMTP|API_KEY|smtpPassword|sk-/);
    expect(widget).not.toMatch(/reopen|Continue this conversation|30 days/);
    expect(widget).not.toMatch(/gtag|sendBeacon/);
    expect(widget).toContain('from "@/lib/analytics/actions"');
    expect(widget).toContain('trackAnalyticsAction("chatbot_message")');
    expect(widget).not.toContain("trackAnalyticsAction(trimmed");
    expect(widget).not.toContain("trackAnalyticsAction(text");
    expect(api).toContain("/chat/start");
    expect(api).toContain("/chat/message");
    expect(api).toContain("/chat/checkpoint");
    expect(api).toContain("/chat/complete");
    expect(api).toContain("/chat/status");
    expect(api).toContain("/chat/interpret");
    const interpretCall = widget.slice(widget.indexOf("async function interpretDescription"), widget.indexOf("const messageSyncing"));
    expect(interpretCall).toContain("interpretChatRequirement");
    expect(interpretCall).not.toContain("trackAnalyticsAction");
    expect(interpretCall).not.toContain("visitorId");
    const interpretRequest = api.slice(api.indexOf("export async function interpretChatRequirement"), api.indexOf("function isInterpretation"));
    expect(interpretRequest).toContain("description");
    expect(interpretRequest).not.toContain("visitorId");
    expect(interpretRequest).not.toContain("trackAnalytics");
    expect(api).not.toMatch(/\/chat\/(reopen|sync|history|conversations|messages|end)/);
  });
});
