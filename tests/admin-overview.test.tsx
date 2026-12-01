/**
 * @vitest-environment jsdom
 */
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AdminPanel } from "../src/components/admin/panel/AdminPanel";

const fetchEnquirySummary = vi.hoisted(() => vi.fn());
const fetchVisitorActivity = vi.hoisted(() => vi.fn());
const fetchConversations = vi.hoisted(() => vi.fn());

vi.mock("../src/lib/admin/auth", () => ({
  currentAccessToken: async () => ({ status: "token" as const, token: "access-token" }),
}));

vi.mock("../src/lib/admin/api", () => ({
  fetchEnquirySummary,
  fetchVisitorActivity,
  fetchConversations,
}));

const enquiry = {
  status: "ok" as const,
  total: 4,
  byNotificationStatus: { pending: 0, sending: 0, sent: 4, failed: 0 },
};

function visitors(recordedVisitors: number | null) {
  return {
    status: "ok" as const,
    activity: {
      period: { start: "2026-09-03", end: "2026-12-01", timeZone: "Europe/London" as const },
      summary: { recordedVisitors, returningVisitors: 0, visitorDays: recordedVisitors, truncated: recordedVisitors === null },
      items: [],
      nextOffset: null,
    },
  };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function figure(label: string): string {
  const heading = screen.getByRole("heading", { name: label });
  const value = heading.parentElement?.querySelector("p");
  return value?.textContent ?? "";
}

describe("admin overview counts", () => {
  it("shows saved enquiry, visitor, and conversation counts", async () => {
    fetchEnquirySummary.mockResolvedValue(enquiry);
    fetchVisitorActivity.mockResolvedValue(visitors(3));
    fetchConversations.mockImplementation(async (_token: string, query: { cursor?: string | null }) => {
      if (!query.cursor) {
        return {
          status: "ok" as const,
          items: [{ conversationId: "11111111-1111-4111-8111-111111111111" }],
          cursor: "next",
        };
      }
      return {
        status: "ok" as const,
        items: [{ conversationId: "22222222-2222-4222-8222-222222222222" }],
        cursor: null,
      };
    });

    render(<AdminPanel health="ok" onSignOut={async () => undefined} />);

    await waitFor(() => {
      expect(figure("Total visitors")).toBe("3");
    });
    expect(figure("Total enquiries")).toBe("4");
    expect(figure("Pending notifications")).toBe("0");
    expect(figure("Chatbot conversations")).toBe("2");
    expect(screen.queryByText("Not connected")).toBeNull();
  });

  it("shows an error and retries a failed visitor read", async () => {
    fetchEnquirySummary.mockResolvedValue(enquiry);
    fetchVisitorActivity.mockResolvedValueOnce({ status: "unavailable" }).mockResolvedValueOnce(visitors(1));
    fetchConversations.mockResolvedValue({ status: "ok", items: [], cursor: null });

    render(<AdminPanel health="ok" onSignOut={async () => undefined} />);

    expect(await screen.findByRole("button", { name: "Try again" })).toBeVisible();
    await waitFor(() => {
      expect(figure("Total visitors")).toBe("Could not be loaded");
    });
    expect(figure("Chatbot conversations")).toBe("0");

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    await waitFor(() => {
      expect(figure("Total visitors")).toBe("1");
    });
    expect(fetchVisitorActivity).toHaveBeenCalledTimes(2);
  });

  it("does not show a conversation count when the list is incomplete", async () => {
    fetchEnquirySummary.mockResolvedValue(enquiry);
    fetchVisitorActivity.mockResolvedValue(visitors(0));
    fetchConversations.mockResolvedValue({ status: "ok", items: [{ conversationId: "x" }], cursor: "next" });

    render(<AdminPanel health="ok" onSignOut={async () => undefined} />);

    await waitFor(() => {
      expect(figure("Chatbot conversations")).toBe("Could not be loaded");
    });
    expect(screen.getByRole("button", { name: "Try again" })).toBeVisible();
  });
});
