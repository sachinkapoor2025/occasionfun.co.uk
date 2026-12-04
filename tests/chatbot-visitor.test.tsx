/**
 * @vitest-environment jsdom
 */
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EnquiryChat } from "../src/components/chat/EnquiryChat";
import { GREETING } from "../src/lib/chatbot/copy";
import { CHAT_SESSION_KEY } from "../src/lib/chatbot/endpoint";
import { TRANSCRIPT_STORAGE_KEY } from "../src/lib/chatbot/local-transcript";
import { resetSessionCache } from "../src/lib/chatbot/session";

const CONVERSATION_ID = "11111111-1111-4111-8111-111111111111";
const TOKEN = "token-token-token-token";

afterEach(() => {
  cleanup();
  localStorage.clear();
  resetSessionCache();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function jsonResponse(status: number, body: unknown) {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  });
}

function greeting(content = GREETING) {
  return { messageId: "greet", role: "assistant", content, createdAt: "2026-11-29T12:00:00.000Z" };
}

function installFetch(messageHandler?: (body: { clientMessageId: string; message: string }) => Promise<unknown> | unknown) {
  vi.stubEnv("NEXT_PUBLIC_CONTACT_ENDPOINT", "https://demo.example.com/contact");
  const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    calls.push({ url, body });
    if (url.includes("/chat/start")) {
      return jsonResponse(201, { token: TOKEN, conversation: { ...active([greeting()]), conversationId: CONVERSATION_ID } });
    }
    if (url.includes("/chat/status") || url.includes("/chat/checkpoint")) {
      return jsonResponse(200, { conversation: active([greeting()]) });
    }
    if (url.includes("/chat/complete")) {
      return jsonResponse(200, { conversation: { status: "COMPLETED", messages: [greeting()] } });
    }
    if (url.includes("/chat/message") && messageHandler) {
      return messageHandler({ clientMessageId: String(body.clientMessageId), message: String(body.message) });
    }
    return jsonResponse(500, {});
  });
  return calls;
}

function active(messages: Array<Record<string, unknown>>) {
  return { status: "ACTIVE", messages };
}

function openChat() {
  render(<EnquiryChat />);
  fireEvent.click(screen.getByRole("button", { name: "Ask OccasionFun" }));
}

async function startChat() {
  openChat();
  fireEvent.change(screen.getByLabelText("Full name"), { target: { value: "Ada Lovelace" } });
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "ada@example.com" } });
  fireEvent.change(screen.getByLabelText("Phone"), { target: { value: "+44 7700 900123" } });
  fireEvent.click(screen.getByRole("button", { name: /start conversation/i }));
  expect(await screen.findByRole("button", { name: "Send" })).toBeInTheDocument();
}

describe("visitor chat", () => {
  it("opens the guided enquiry and keeps free text available", async () => {
    installFetch((body) =>
      jsonResponse(200, {
        conversation: active([
          greeting(),
          { messageId: body.clientMessageId, role: "visitor", content: body.message, createdAt: "2026-11-29T12:01:00.000Z" },
          { messageId: "reply", role: "assistant", content: "OccasionFun publishes these service areas.", createdAt: "2026-11-29T12:01:01.000Z" },
        ]),
      }),
    );
    await startChat();
    expect(screen.getByRole("button", { name: "Choose services" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Explore our services" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Message")).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Choose services" }));
    expect(screen.getByRole("checkbox", { name: /Software development/ })).toBeInTheDocument();
    expect(screen.getByLabelText("Message")).toBeEnabled();
    expect(screen.getByRole("dialog").textContent).not.toContain(TOKEN);
    expect(screen.getByRole("dialog").textContent).not.toContain(CONVERSATION_ID);
  });

  it("shows syncing until the backend confirms the message, then saved", async () => {
    let release: ((value: unknown) => void) | undefined;
    const calls = installFetch(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    await startChat();
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "What services do you provide?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    const bubble = (await screen.findByText("What services do you provide?")).closest("article");
    expect(bubble).toHaveTextContent("Syncing");
    expect(bubble).not.toHaveTextContent("Saved");
    const clientMessageId = String(calls.find((call) => call.url.includes("/chat/message"))?.body.clientMessageId);
    release?.(
      jsonResponse(200, {
        conversation: active([
          greeting(),
          {
            messageId: clientMessageId,
            role: "visitor",
            content: "What services do you provide?",
            createdAt: "2026-11-29T12:01:00.000Z",
          },
        ]),
      }),
    );
    expect(await screen.findByText("Saved")).toBeInTheDocument();
    expect(bubble).toHaveTextContent("Saved");
    expect(bubble).not.toHaveTextContent("Syncing");
  });

  it("keeps a failed message and retries it with the same id", async () => {
    const attempts: string[] = [];
    installFetch((body) => {
      attempts.push(body.clientMessageId);
      if (attempts.length === 1) return Promise.reject(new Error("offline"));
      return jsonResponse(200, {
        conversation: active([
          greeting(),
          { messageId: body.clientMessageId, role: "visitor", content: body.message, createdAt: "2026-11-29T12:01:00.000Z" },
        ]),
      });
    });
    await startChat();
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "We need a website." } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText("Failed")).toBeInTheDocument();
    expect(screen.getByText("We need a website.")).toBeInTheDocument();
    expect(screen.getByText(/Check your connection/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Saved")).toBeInTheDocument();
    expect(screen.getAllByText("We need a website.")).toHaveLength(1);
    expect(attempts[0]).toBe(attempts[1]);
  });

  it("reports an unavailable backend and a transcript limit without dropping the message", async () => {
    installFetch(() => jsonResponse(503, { error: "unavailable" }));
    await startChat();
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "We need a website." } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText(/unavailable right now/)).toBeInTheDocument();
    expect(screen.getByText("We need a website.")).toBeInTheDocument();
    expect(screen.getByText("Failed")).toBeInTheDocument();
    cleanup();
    resetSessionCache();
    localStorage.clear();

    installFetch(() => jsonResponse(413, { error: "transcript_too_large" }));
    await startChat();
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Please keep this text." } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText(/can't accept more text/)).toBeInTheDocument();
    expect(screen.getByText("Please keep this text.")).toBeInTheDocument();
  });

  it("keeps the message when the capability token is rejected", async () => {
    installFetch(() => jsonResponse(404, { error: "not_found" }));
    await startChat();
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "We need a website." } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText(/could not be confirmed/)).toBeInTheDocument();
    expect(screen.getByText("We need a website.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /continue this conversation/i })).not.toBeInTheDocument();
  });

  it("does not reopen a completed conversation after refresh", async () => {
    vi.stubEnv("NEXT_PUBLIC_CONTACT_ENDPOINT", "https://demo.example.com/contact");
    localStorage.setItem(CHAT_SESSION_KEY, JSON.stringify({ conversationId: CONVERSATION_ID, token: TOKEN }));
    vi.stubGlobal("fetch", () =>
      jsonResponse(200, {
        conversation: { status: "COMPLETED", messages: [greeting("The saved tender note stays on the server.")] },
      }),
    );
    openChat();
    expect(await screen.findByText("This chat has ended.")).toBeInTheDocument();
    expect(screen.queryByLabelText("Message")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /continue this conversation/i })).not.toBeInTheDocument();
    expect(localStorage.getItem(CHAT_SESSION_KEY)).toBeNull();
    cleanup();
    resetSessionCache();
    render(<EnquiryChat />);
    fireEvent.click(screen.getByRole("button", { name: "Ask OccasionFun" }));
    expect(screen.getByRole("button", { name: /start conversation/i })).toBeInTheDocument();
    expect(screen.queryByText("This chat has ended.")).not.toBeInTheDocument();
    expect(screen.queryByText("The saved tender note stays on the server.")).not.toBeInTheDocument();
  });

  it("restores an unfinished conversation and an unconfirmed message", async () => {
    vi.stubEnv("NEXT_PUBLIC_CONTACT_ENDPOINT", "https://demo.example.com/contact");
    localStorage.setItem(CHAT_SESSION_KEY, JSON.stringify({ conversationId: CONVERSATION_ID, token: TOKEN }));
    localStorage.setItem(
      TRANSCRIPT_STORAGE_KEY,
      JSON.stringify([
        { messageId: "local-1", role: "visitor", content: "Still on this browser", createdAt: "2026-11-29T12:02:00.000Z", persist: "failed" },
      ]),
    );
    vi.stubGlobal("fetch", () => jsonResponse(200, { conversation: active([greeting()]) }));
    openChat();
    expect(await screen.findByText(GREETING)).toBeInTheDocument();
    expect(screen.getByText("Still on this browser")).toBeInTheDocument();
    expect(screen.getByText("Failed")).toBeInTheDocument();
    expect(screen.getByLabelText("Message")).toBeEnabled();
    expect(screen.getByRole("dialog").textContent).not.toContain(TOKEN);
  });

  it("ends the chat without offering to continue it", async () => {
    installFetch();
    await startChat();
    fireEvent.click(screen.getByRole("button", { name: "End chat" }));
    const confirmation = screen.getByRole("dialog", { name: "End this conversation?" });
    fireEvent.click(within(confirmation).getByRole("button", { name: "End chat" }));
    expect(await screen.findByText("This chat has ended.")).toBeInTheDocument();
    expect(screen.queryByLabelText("Message")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /continue this conversation/i })).not.toBeInTheDocument();
    expect(localStorage.getItem(CHAT_SESSION_KEY)).toBeNull();
  });

  it("keeps the panel inside the mobile viewport", () => {
    openChat();
    const dialog = screen.getByRole("dialog");
    expect(dialog.className).toContain("100dvh");
    expect(dialog.className).toContain("100vw");
    expect(dialog.className).toContain("min-w-0");
    const launcher = screen.getByRole("button", { name: "Ask OccasionFun" });
    expect(launcher.parentElement?.className).toContain("right-4");
    expect(launcher.parentElement?.className).toContain("bottom-[max(1rem,env(safe-area-inset-bottom))]");
  });

  it("still starts a chat when browser storage is unavailable", async () => {
    installFetch();
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("denied");
    });
    await startChat();
    expect(screen.getByRole("button", { name: "Choose services" })).toBeInTheDocument();
  });

  it("continues chatting when end chat is cancelled", async () => {
    installFetch();
    await startChat();
    fireEvent.click(screen.getByRole("button", { name: "End chat" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue chatting" }));
    expect(screen.queryByRole("dialog", { name: "End this conversation?" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Message")).toBeEnabled();
    expect(screen.queryByText("This chat has ended.")).not.toBeInTheDocument();
  });

  it("does not complete the chat twice and keeps it open when completion fails", async () => {
    let completeCalls = 0;
    let release: ((value: unknown) => void) | undefined;
    vi.stubEnv("NEXT_PUBLIC_CONTACT_ENDPOINT", "https://demo.example.com/contact");
    vi.stubGlobal("fetch", (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/chat/start")) {
        return jsonResponse(201, { token: TOKEN, conversation: { ...active([greeting()]), conversationId: CONVERSATION_ID } });
      }
      if (url.includes("/chat/complete")) {
        completeCalls += 1;
        return new Promise((resolve) => {
          release = resolve;
        });
      }
      return jsonResponse(200, { conversation: active([greeting()]) });
    });
    await startChat();
    fireEvent.click(screen.getByRole("button", { name: "End chat" }));
    const confirmation = screen.getByRole("dialog", { name: "End this conversation?" });
    fireEvent.click(within(confirmation).getByRole("button", { name: "End chat" }));
    fireEvent.click(within(confirmation).getByRole("button", { name: "End chat" }));
    expect(completeCalls).toBe(1);
    release?.(jsonResponse(500, { error: "unavailable" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/could not be ended/i);
    expect(screen.queryByText("This chat has ended.")).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "End this conversation?" })).toBeVisible();
  });

  it("leaves an expired conversation closed and keeps the unsent message", async () => {
    installFetch(() => jsonResponse(409, { error: "closed" }));
    await startChat();
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "One more question" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText("This chat has ended.")).toBeInTheDocument();
    expect(screen.getByText("One more question")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /continue this conversation/i })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Message")).not.toBeInTheDocument();
  });
});
