/**
 * @vitest-environment jsdom
 */
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConversationsBoard } from "../src/components/admin/panel/ConversationsBoard";
import type { ConversationDetail, ConversationSummary } from "../src/lib/admin/api";

const fetchConversations = vi.hoisted(() => vi.fn());
const fetchConversation = vi.hoisted(() => vi.fn());

vi.mock("../src/lib/admin/auth", () => ({
  currentAccessToken: async () => ({ status: "token" as const, token: "access-token" }),
}));

vi.mock("../src/lib/admin/api", async () => {
  const actual = await vi.importActual<typeof import("../src/lib/admin/api")>("../src/lib/admin/api");
  return { ...actual, fetchConversations, fetchConversation };
});

const CONVERSATION_ID = "11111111-1111-4111-8111-111111111111";

function summary(overrides: Partial<ConversationSummary> = {}): ConversationSummary {
  return {
    conversationId: CONVERSATION_ID,
    name: "Ada Example",
    email: "ada@example.com",
    phone: "07000000000",
    companyName: "Example Ltd",
    status: "COMPLETED",
    notificationStatus: "SENT",
    closureReason: "MANUAL",
    createdAt: "2026-12-01T09:00:00.000Z",
    closedAt: "2026-12-01T09:10:00.000Z",
    updatedAt: "2026-12-01T09:10:00.000Z",
    visitorMessageCount: 1,
    ...overrides,
  };
}

function detail(): ConversationDetail {
  return {
    ...summary(),
    outboxStatus: "chat-outbox-published",
    enquiry: null,
    messages: [
      {
        messageId: "m1",
        role: "visitor",
        content: "We need a stall for a school fair.",
        createdAt: "2026-12-01T09:01:00.000Z",
        sequence: 1,
      },
    ],
  };
}

function renderBoard() {
  return render(<ConversationsBoard onUnauthorised={vi.fn()} />);
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("chatbot conversations board", () => {
  it("shows loading, then an empty state", async () => {
    fetchConversations.mockResolvedValue({ status: "ok", items: [], cursor: null });
    renderBoard();
    expect(screen.getByText("Loading conversations…")).toBeVisible();
    expect(await screen.findByText("No chatbot conversations match this status and date range.")).toBeVisible();
    expect(fetchConversations).toHaveBeenCalledWith("access-token", { status: "all" });
  });

  it("shows an error without inventing a conversation", async () => {
    fetchConversations.mockResolvedValue({ status: "unavailable" });
    renderBoard();
    expect(await screen.findByText("Conversations could not be loaded. Refresh to try again.")).toBeVisible();
    expect(screen.queryByText(CONVERSATION_ID)).toBeNull();
  });

  it("filters by status and opens the transcript", async () => {
    fetchConversations.mockResolvedValue({ status: "ok", items: [summary()], cursor: "next-page" });
    fetchConversation.mockResolvedValue({ status: "ok", conversation: detail() });
    renderBoard();
    expect(await screen.findByRole("button", { name: "Ada Example" })).toBeVisible();
    expect(screen.getByText("ada@example.com")).toBeVisible();
    expect(screen.getByText(CONVERSATION_ID)).toBeVisible();
    expect(screen.getByText("SENT")).toBeVisible();
    fireEvent.change(screen.getByRole("combobox", { name: "Status" }), { target: { value: "sent" } });
    await waitFor(() => {
      expect(fetchConversations).toHaveBeenCalledWith("access-token", { status: "sent" });
    });
    fireEvent.click(await screen.findByRole("button", { name: "Ada Example" }));
    expect(await screen.findByText("We need a stall for a school fair.")).toBeVisible();
    expect(screen.getByText(/Outbox published/)).toBeVisible();
    expect(screen.getByRole("heading", { name: "Enquiry" })).toBeVisible();
    expect(screen.getByText("Services Not provided")).toBeVisible();
  });

  it("shows the structured enquiry separately from the transcript", async () => {
    fetchConversations.mockResolvedValue({ status: "ok", items: [summary()], cursor: null });
    fetchConversation.mockResolvedValue({
      status: "ok",
      conversation: {
        ...detail(),
        companyName: null,
        enquiry: {
          selectedServices: [{ slug: "cloud-aws-devops", title: "Cloud, AWS and DevOps" }],
          customRequirement: null,
          requirementDescription: "Move the agreed environments.",
          followUps: [{ serviceSlug: "cloud-aws-devops", question: "Which environments?", answer: "" }],
          enquiryStatus: "submitted",
          submittedAt: "2026-12-01T09:10:00.000Z",
        },
      },
    });
    renderBoard();
    fireEvent.click(await screen.findByRole("button", { name: "Ada Example" }));
    expect(await screen.findByText(/Cloud, AWS and DevOps \(Cloud, Infrastructure and DevOps\)/)).toBeVisible();
    expect(screen.getByText(/Move the agreed environments\./)).toBeVisible();
    expect(screen.getByText(/Which environments\? Not provided/)).toBeVisible();
    expect(screen.getByText("Company Not provided")).toBeVisible();
    expect(screen.getByRole("heading", { name: "Conversation" })).toBeVisible();
    expect(screen.getByText("We need a stall for a school fair.")).toBeVisible();
  });

  it("requests the next page with the returned cursor", async () => {
    fetchConversations.mockResolvedValue({ status: "ok", items: [summary()], cursor: "next-page" });
    renderBoard();
    fireEvent.click(await screen.findByRole("button", { name: "Next" }));
    await waitFor(() => {
      expect(fetchConversations).toHaveBeenCalledWith("access-token", { status: "all", cursor: "next-page" });
    });
  });

  it("rejects a date range that is missing one end", async () => {
    fetchConversations
      .mockResolvedValueOnce({ status: "ok", items: [], cursor: null })
      .mockResolvedValue({ status: "invalid_query" });
    renderBoard();
    expect(await screen.findByText("No chatbot conversations match this status and date range.")).toBeVisible();
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-12-02" } });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-12-01" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply dates" }));
    expect(await screen.findByText("Choose both dates, with the start on or before the end.")).toBeVisible();
  });
});
