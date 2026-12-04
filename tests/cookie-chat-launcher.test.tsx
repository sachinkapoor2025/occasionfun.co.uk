/**
 * @vitest-environment jsdom
 */
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EnquiryChat } from "../src/components/chat/EnquiryChat";
import { CookiePreferences } from "../src/components/cookies/CookiePreferences";
import {
  CONSENT_PROMPT_DELAY_MS,
  CookieBanner,
  resetConsentPromptSchedule,
} from "../src/components/cookies/CookieBanner";
import { SiteChrome } from "../src/components/layout/SiteChrome";
import {
  CONSENT_STORAGE_KEY,
  createConsentRecord,
  isAnalyticsConsentGranted,
  resetConsentSession,
  withdrawAnalytics,
} from "../src/lib/consent";

const navigation = vi.hoisted(() => ({ pathname: "/" }));

vi.mock("next/navigation", () => ({
  usePathname: () => navigation.pathname,
}));

const NOW = new Date("2026-11-24T10:30:00.000Z");

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  resetConsentSession();
  resetConsentPromptSchedule();
  navigation.pathname = "/";
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function revealConsentModal() {
  act(() => {
    vi.advanceTimersByTime(CONSENT_PROMPT_DELAY_MS);
  });
}

describe("chat launcher and consent modal", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it("keeps a circular launcher mounted under the pending modal", () => {
    render(
      <>
        <EnquiryChat />
        <CookieBanner />
      </>,
    );
    const launcher = screen.getByRole("button", { name: "Ask OccasionFun" });
    expect(launcher.className).toContain("rounded-full");
    expect(launcher.className).toContain("h-14");
    expect(launcher.className).toContain("sm:h-16");
    expect(launcher.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    expect(launcher.parentElement?.className).toContain("z-40");
    expect(launcher.parentElement?.className).toContain("bottom-[max(1rem,env(safe-area-inset-bottom))]");
    expect(launcher.parentElement?.className).toContain("right-4");
    expect(launcher.className).toContain("enquiry-launcher-float");
    expect(launcher).toBeEnabled();

    revealConsentModal();
    const dialog = screen.getByRole("dialog", { name: "Cookie preferences" });
    expect(dialog.closest(".z-50")).not.toBeNull();
    expect(launcher.closest("[inert]")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Ask OccasionFun", hidden: true })).toBe(launcher);
    fireEvent.click(screen.getByRole("button", { name: "Essential only" }));
    expect(screen.queryByRole("dialog", { name: "Cookie preferences" })).not.toBeInTheDocument();
    expect(isAnalyticsConsentGranted()).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Ask OccasionFun" }));
    const chat = screen.getByRole("dialog");
    expect(chat.className).toContain("100dvh");
    expect(chat.className).toContain("100vw");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ask OccasionFun" })).toHaveFocus();
  });

  it("leaves the launcher available for essential, analytics and withdrawal choices", () => {
    localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify(createConsentRecord("essential", NOW)));
    const essential = render(<EnquiryChat />);
    expect(screen.getByRole("button", { name: "Ask OccasionFun" })).toBeEnabled();
    essential.unmount();

    localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify(createConsentRecord("all", NOW)));
    const allowed = render(
      <>
        <EnquiryChat />
        <CookieBanner />
      </>,
    );
    revealConsentModal();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ask OccasionFun" })).toBeEnabled();
    allowed.unmount();

    withdrawAnalytics(NOW);
    render(
      <>
        <EnquiryChat />
        <CookiePreferences />
      </>,
    );
    expect(screen.getByText(/Current choice: essential only/)).toBeVisible();
    expect(isAnalyticsConsentGranted()).toBe(false);
    expect(screen.getByRole("button", { name: "Ask OccasionFun" })).toBeEnabled();
  });

  it("does not render the chatbot on the admin route", () => {
    navigation.pathname = "/admin";
    render(
      <SiteChrome>
        <p>Admin page</p>
      </SiteChrome>,
    );
    expect(screen.getByText("Admin page")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Ask OccasionFun" })).not.toBeInTheDocument();
  });
});
