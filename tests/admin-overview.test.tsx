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

  it("explains each figure and opens the matching section", async () => {
    fetchEnquirySummary.mockResolvedValue(enquiry);
    fetchVisitorActivity.mockResolvedValue(visitors(3));
    fetchConversations.mockResolvedValue({ status: "ok", items: [], cursor: null });

    render(<AdminPanel health="ok" onSignOut={async () => undefined} />);

    expect(await screen.findByRole("heading", { name: "Overview" })).toBeVisible();
    expect(screen.getByText(/Monitor website visitors, contact form enquiries/)).toBeVisible();
    expect(screen.getByRole("tooltip", { name: /latest 90 London days/ })).toHaveTextContent(
      "People who chose essential cookies only are not included",
    );
    expect(screen.getByRole("tooltip", { name: /not a count of unread enquiries/ })).toBeVisible();
    expect(screen.getByRole("tooltip", { name: /not limited to a date range/ })).toBeVisible();
    expect(screen.getByRole("tooltip", { name: /too long to count completely/ })).toBeVisible();
    expect(screen.getByRole("tooltip", { name: "Opens Visitors & Activity." })).toBeVisible();
    expect(screen.getByRole("tooltip", { name: "Opens the Visitors & Activity section." })).toBeVisible();
    expect(screen.getByRole("heading", { name: "No combined activity list is available" })).toBeVisible();
    expect(screen.queryByText(/ago/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /View enquiries/ }));

    expect(screen.getByRole("heading", { name: "Enquiries", level: 1 })).toBeVisible();
  });

  it("keeps the figures in a loading or disconnected state without inventing numbers", () => {
    fetchEnquirySummary.mockReturnValue(new Promise(() => undefined));
    fetchVisitorActivity.mockReturnValue(new Promise(() => undefined));
    fetchConversations.mockReturnValue(new Promise(() => undefined));

    const { unmount } = render(<AdminPanel health="ok" onSignOut={async () => undefined} />);
    expect(figure("Total visitors")).toBe("Loading…");
    expect(figure("Total enquiries")).toBe("Loading…");
    unmount();

    render(<AdminPanel health="unavailable" onSignOut={async () => undefined} />);
    expect(figure("Chatbot conversations")).toBe("Not connected");
    expect(screen.getByRole("heading", { name: "No combined activity list is available" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: /View conversations/ }));
    expect(screen.getByRole("heading", { name: "Chatbot Conversations", level: 1 })).toBeVisible();
  });
});
