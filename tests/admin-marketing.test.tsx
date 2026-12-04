/**
 * @vitest-environment jsdom
 */
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MarketingBoard } from "../src/components/admin/panel/MarketingBoard";

const fetchMarketingSettings = vi.hoisted(() => vi.fn());
const saveMarketingSender = vi.hoisted(() => vi.fn());

vi.mock("../src/lib/admin/auth", () => ({
  currentAccessToken: async () => ({ status: "token" as const, token: "access-token" }),
}));

vi.mock("../src/lib/admin/marketing-api", () => ({
  fetchMarketingSettings,
  saveMarketingSettings: vi.fn(),
  testMarketingConnection: vi.fn(),
  sendMarketingTestEmail: vi.fn(),
  saveMarketingSender,
  saveMarketingAllowlist: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("marketing settings board", () => {
  it("shows the shared SMTP secret and a blocked allowlist", async () => {
    fetchMarketingSettings.mockResolvedValue({
      status: "ok",
      settings: {
        configured: true,
        host: "mail.example.com",
        port: 465,
        username: "marketing",
        passwordSet: true,
        updatedAt: "2026-11-28T12:00:00.000Z",
      },
      senders: [],
      allowlist: { emails: [], campaignSending: "blocked" },
      audit: [],
    });
    render(<MarketingBoard onUnauthorised={vi.fn()} />);
    expect(await screen.findByText("The shared SMTP secret is configured. No marketing password is stored.")).toBeVisible();
    expect(screen.queryByPlaceholderText("Saved password stays unless you replace it")).toBeNull();
    expect(screen.queryByLabelText("Password")).toBeNull();
    expect(screen.getByText(/This saved list is not marketing consent/)).toBeVisible();
    expect(screen.getByText(/It does not prove ownership/)).toBeVisible();
    expect(screen.queryByDisplayValue("mailbox-secret-value")).toBeNull();
    expect(screen.queryByText("Verified")).toBeNull();
  });

  it("edits a sender without sending a verification status", async () => {
    const overview = {
      status: "ok" as const,
      settings: {
        configured: true,
        host: "mail.example.com",
        port: 465 as const,
        username: "marketing",
        passwordSet: true,
        updatedAt: "2026-11-28T12:00:00.000Z",
      },
      senders: [
        {
          id: "11111111-1111-4111-8111-111111111111",
          fromName: "OccasionFun",
          fromEmail: "news@example.com",
          smtpTestStatus: "smtp-accepted" as const,
          smtpAcceptedAt: "2026-11-28T12:00:00.000Z",
          updatedAt: "2026-11-28T12:00:00.000Z",
        },
      ],
      allowlist: { emails: [], campaignSending: "blocked" as const },
      audit: [],
    };
    fetchMarketingSettings.mockResolvedValue(overview);
    saveMarketingSender.mockResolvedValue({
      ...overview,
      senders: [{ ...overview.senders[0], fromEmail: "other@example.com", smtpTestStatus: "untested", smtpAcceptedAt: null }],
    });
    render(<MarketingBoard onUnauthorised={vi.fn()} />);
    expect(await screen.findByText("SMTP accepted")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByDisplayValue("news@example.com"), { target: { value: "other@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Save sender" }));
    expect(await screen.findByText("Sender updated. Changing the email clears the SMTP accepted status.")).toBeVisible();
    expect(saveMarketingSender).toHaveBeenCalledWith("access-token", {
      id: "11111111-1111-4111-8111-111111111111",
      fromName: "OccasionFun",
      fromEmail: "other@example.com",
    });
    expect(JSON.stringify(saveMarketingSender.mock.calls)).not.toContain("verificationStatus");
    expect(JSON.stringify(saveMarketingSender.mock.calls)).not.toContain("smtpTestStatus");
  });
});
