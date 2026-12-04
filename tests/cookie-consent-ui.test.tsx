/**
 * @vitest-environment jsdom
 */
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AdminPanel } from "../src/components/admin/panel/AdminPanel";
import { CONSENT_PROMPT_DELAY_MS, CookieBanner, resetConsentPromptSchedule } from "../src/components/cookies/CookieBanner";
import { CookiePreferences } from "../src/components/cookies/CookiePreferences";
import {
  ANALYTICS_SESSION_ID_KEY,
  ANALYTICS_VISITOR_ID_KEY,
  CONSENT_STORAGE_KEY,
  WITHDRAWAL_BLOCK_KEY,
  createConsentRecord,
  isAnalyticsConsentGranted,
  resetConsentSession,
} from "../src/lib/consent";
import CookiesPage from "../src/app/cookies/page";
import PrivacyPage from "../src/app/privacy/page";

const NOW = new Date("2026-11-24T10:30:00.000Z");

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  resetConsentSession();
  resetConsentPromptSchedule();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function revealConsentModal() {
  act(() => {
    vi.advanceTimersByTime(CONSENT_PROMPT_DELAY_MS);
  });
}

describe("cookie banner", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it("shows the modal after two seconds and not before", () => {
    render(<CookieBanner />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(CONSENT_PROMPT_DELAY_MS - 1);
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.getByRole("dialog", { name: "Cookie preferences" })).toBeVisible();
    expect(screen.getByRole("dialog")).toHaveAttribute("aria-modal", "true");
    expect(screen.getByRole("button", { name: "Essential only" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Allow analytics" })).toBeVisible();
  });

  it("does not restart the delay when the modal remounts while still pending", () => {
    const first = render(<CookieBanner />);
    const elapsed = 1000;
    act(() => {
      vi.advanceTimersByTime(elapsed);
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    first.unmount();

    render(<CookieBanner />);
    act(() => {
      vi.advanceTimersByTime(CONSENT_PROMPT_DELAY_MS - elapsed - 1);
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.getByRole("dialog", { name: "Cookie preferences" })).toBeVisible();
  });

  it("shows the banner for legacy and invalid consent", () => {
    localStorage.setItem(
      CONSENT_STORAGE_KEY,
      JSON.stringify({ value: "all", updatedAt: NOW.toISOString() }),
    );
    const legacy = render(<CookieBanner />);
    revealConsentModal();
    expect(screen.getByRole("dialog", { name: "Cookie preferences" })).toBeVisible();
    legacy.unmount();
    resetConsentPromptSchedule();

    localStorage.setItem(CONSENT_STORAGE_KEY, "{");
    render(<CookieBanner />);
    revealConsentModal();
    expect(screen.getByRole("dialog", { name: "Cookie preferences" })).toBeVisible();
  });

  it("hides the banner after a valid choice and does not show it again", () => {
    localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify(createConsentRecord("essential", NOW)));
    const { unmount } = render(<CookieBanner />);
    revealConsentModal();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    unmount();

    localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify(createConsentRecord("all", NOW)));
    render(<CookieBanner />);
    revealConsentModal();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("saves essential only without granting analytics", () => {
    render(<CookieBanner />);
    revealConsentModal();
    fireEvent.click(screen.getByRole("button", { name: "Essential only" }));
    const stored = JSON.parse(localStorage.getItem(CONSENT_STORAGE_KEY) ?? "");
    expect(stored.version).toBe(1);
    expect(stored.value).toBe("essential");
    expect(stored.categories).toEqual({ essential: true, analytics: false });
    expect(isAnalyticsConsentGranted()).toBe(false);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("stores a valid analytics choice without tracking", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const randomUUID = vi.spyOn(crypto, "randomUUID");
    render(<CookieBanner />);
    revealConsentModal();
    fireEvent.click(screen.getByRole("button", { name: "Allow analytics" }));

    const stored = JSON.parse(localStorage.getItem(CONSENT_STORAGE_KEY) ?? "");
    expect(stored.version).toBe(1);
    expect(stored.value).toBe("all");
    expect(stored.categories.analytics).toBe(true);
    expect(isAnalyticsConsentGranted()).toBe(true);
    expect(localStorage.getItem(ANALYTICS_VISITOR_ID_KEY)).toBeNull();
    expect(sessionStorage.getItem(ANALYTICS_SESSION_ID_KEY)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(randomUUID).not.toHaveBeenCalled();
    expect(document.querySelector("script[src*='googletagmanager']")).toBeNull();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("explains a failed save and keeps the banner available for retry", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    render(<CookieBanner />);
    revealConsentModal();
    fireEvent.click(screen.getByRole("button", { name: "Allow analytics" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/could not save your cookie preference/i);
    expect(screen.getByRole("dialog")).toBeVisible();
    expect(isAnalyticsConsentGranted()).toBe(false);
  });

  it("keeps the banner open when analytics consent cannot clear the withdrawal flag", () => {
    localStorage.setItem(WITHDRAWAL_BLOCK_KEY, "1");
    const rawRemove = Storage.prototype.removeItem;
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(function (this: Storage, key: string) {
      if (key === WITHDRAWAL_BLOCK_KEY) throw new Error("quota");
      return rawRemove.call(this, key);
    });
    render(<CookieBanner />);
    revealConsentModal();
    fireEvent.click(screen.getByRole("button", { name: "Allow analytics" }));
    expect(screen.getByRole("dialog")).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent(/could not fully save your cookie preference/i);
    expect(screen.queryByText(/analytics allowed/i)).not.toBeInTheDocument();
    expect(isAnalyticsConsentGranted()).toBe(false);
    expect(localStorage.getItem(WITHDRAWAL_BLOCK_KEY)).toBe("1");
  });

  it("hides the banner when another tab stores a valid choice", () => {
    render(<CookieBanner />);
    revealConsentModal();
    expect(screen.getByRole("dialog")).toBeVisible();
    localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify(createConsentRecord("essential", NOW)));
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: CONSENT_STORAGE_KEY }));
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("does not dismiss on escape or a backdrop click, and restores focus and scroll", () => {
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => undefined);
    Object.defineProperty(window, "scrollX", { configurable: true, value: 12 });
    Object.defineProperty(window, "scrollY", { configurable: true, value: 34 });
    render(
      <>
        <button type="button">Background control</button>
        <CookieBanner />
      </>,
    );
    const background = screen.getByRole("button", { name: "Background control" });
    background.focus();
    revealConsentModal();

    const dialog = screen.getByRole("dialog", { name: "Cookie preferences" });
    expect(dialog).toHaveFocus();
    expect(document.body.style.overflow).toBe("hidden");
    expect(background.closest("[inert]")).not.toBeNull();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(dialog).toBeVisible();

    const backdrop = document.querySelector("[data-cookie-backdrop]");
    expect(backdrop).not.toBeNull();
    fireEvent.click(backdrop!);
    expect(dialog).toBeVisible();

    const essential = screen.getByRole("button", { name: "Essential only" });
    const allow = screen.getByRole("button", { name: "Allow analytics" });
    allow.focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).not.toBe(background);
    expect(dialog.contains(document.activeElement)).toBe(true);

    essential.focus();
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(background);

    fireEvent.click(essential);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(document.body.style.overflow).toBe("");
    expect(background.closest("[inert]")).toBeNull();
    expect(background).toHaveFocus();
    expect(scrollTo).toHaveBeenCalledWith(12, 34);
  });

  it("still accepts a choice when reduced motion is requested", () => {
    vi.stubGlobal(
      "matchMedia",
      vi.fn().mockImplementation((query: string) => ({
        matches: query.includes("reduce"),
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    );
    render(<CookieBanner />);
    revealConsentModal();
    expect(screen.getByRole("dialog")).toHaveClass("motion-reduce:animate-none");
    fireEvent.click(screen.getByRole("button", { name: "Essential only" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(isAnalyticsConsentGranted()).toBe(false);
  });
});

describe("cookie settings", () => {
  it("shows the current preference and can change or withdraw it", () => {
    localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify(createConsentRecord("essential", NOW)));
    render(<CookiePreferences />);
    expect(screen.getByText(/Current choice: essential only/)).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Allow analytics" }));
    expect(screen.getByText(/Current choice: analytics allowed/)).toBeVisible();
    expect(isAnalyticsConsentGranted()).toBe(true);

    localStorage.setItem(ANALYTICS_VISITOR_ID_KEY, "visitor-to-remove");
    sessionStorage.setItem(ANALYTICS_SESSION_ID_KEY, "session-to-remove");
    sessionStorage.setItem("CognitoIdentityServiceProvider.example.accessToken", "admin-token");
    fireEvent.click(screen.getByRole("button", { name: "Essential only" }));

    expect(screen.getByText(/Current choice: essential only/)).toBeVisible();
    expect(isAnalyticsConsentGranted()).toBe(false);
    expect(localStorage.getItem(ANALYTICS_VISITOR_ID_KEY)).toBeNull();
    expect(sessionStorage.getItem(ANALYTICS_SESSION_ID_KEY)).toBeNull();
    expect(sessionStorage.getItem("CognitoIdentityServiceProvider.example.accessToken")).toBe(
      "admin-token",
    );
  });

  it("asks for a new choice when the stored record is legacy", () => {
    localStorage.setItem(
      CONSENT_STORAGE_KEY,
      JSON.stringify({ value: "all", updatedAt: NOW.toISOString() }),
    );
    render(<CookiePreferences />);
    expect(screen.getByText(/does not allow analytics/i)).toBeVisible();
    expect(isAnalyticsConsentGranted()).toBe(false);
  });

  it("does not claim withdrawal succeeded when saving fails", () => {
    localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify(createConsentRecord("all", NOW)));
    localStorage.setItem(ANALYTICS_VISITOR_ID_KEY, "visitor-stays");
    const view = render(<CookiePreferences />);
    expect(screen.getByText(/analytics allowed/i)).toBeVisible();
    view.unmount();

    const rawSet = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      if (key === CONSENT_STORAGE_KEY) throw new Error("quota");
      return rawSet.call(this, key, value);
    });
    render(<CookiePreferences />);
    fireEvent.click(screen.getByRole("button", { name: "Essential only" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/could not save your essential-only choice/i);
    expect(screen.getByText(/Analytics is off/i)).toBeVisible();
    expect(screen.queryByText(/analytics allowed/i)).not.toBeInTheDocument();
    expect(localStorage.getItem(WITHDRAWAL_BLOCK_KEY)).toBe("1");
    expect(JSON.parse(localStorage.getItem(CONSENT_STORAGE_KEY) ?? "").value).toBe("all");
    expect(localStorage.getItem(ANALYTICS_VISITOR_ID_KEY)).toBe("visitor-stays");
    expect(isAnalyticsConsentGranted()).toBe(false);
  });

  it("follows a withdrawal block and a later choice from another tab", () => {
    localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify(createConsentRecord("all", NOW)));
    render(<CookiePreferences />);
    expect(screen.getByText(/Current choice: analytics allowed/)).toBeVisible();

    localStorage.setItem(WITHDRAWAL_BLOCK_KEY, "1");
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: WITHDRAWAL_BLOCK_KEY }));
    });
    expect(screen.queryByText(/analytics allowed/i)).not.toBeInTheDocument();
    expect(screen.getByText(/Analytics is off/i)).toBeVisible();
    expect(isAnalyticsConsentGranted()).toBe(false);

    localStorage.setItem(
      CONSENT_STORAGE_KEY,
      JSON.stringify(createConsentRecord("all", new Date("2026-11-24T15:00:00.000Z"))),
    );
    localStorage.removeItem(WITHDRAWAL_BLOCK_KEY);
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: CONSENT_STORAGE_KEY }));
      window.dispatchEvent(new StorageEvent("storage", { key: WITHDRAWAL_BLOCK_KEY }));
    });
    expect(screen.getByText(/Current choice: analytics allowed/)).toBeVisible();
    expect(isAnalyticsConsentGranted()).toBe(true);
  });

  it("does not enable analytics when the new choice cannot clear the withdrawal flag", () => {
    localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify(createConsentRecord("all", NOW)));
    localStorage.setItem(WITHDRAWAL_BLOCK_KEY, "1");
    const rawRemove = Storage.prototype.removeItem;
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(function (this: Storage, key: string) {
      if (key === WITHDRAWAL_BLOCK_KEY) throw new Error("quota");
      return rawRemove.call(this, key);
    });
    render(<CookiePreferences />);
    fireEvent.click(screen.getByRole("button", { name: "Allow analytics" }));

    expect(screen.getByRole("alert")).toHaveTextContent(/could not fully save your cookie preference/i);
    expect(screen.getByText(/Analytics is off/i)).toBeVisible();
    expect(screen.queryByText(/analytics allowed/i)).not.toBeInTheDocument();
    expect(localStorage.getItem(WITHDRAWAL_BLOCK_KEY)).toBe("1");
    expect(isAnalyticsConsentGranted()).toBe(false);

    vi.restoreAllMocks();
    fireEvent.click(screen.getByRole("button", { name: "Allow analytics" }));
    expect(screen.getByText(/Current choice: analytics allowed/)).toBeVisible();
    expect(localStorage.getItem(WITHDRAWAL_BLOCK_KEY)).toBeNull();
    expect(isAnalyticsConsentGranted()).toBe(true);
  });

  it("says the withdrawal could not be saved when storage refuses every write", () => {
    localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify(createConsentRecord("all", NOW)));
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    render(<CookiePreferences />);
    fireEvent.click(screen.getByRole("button", { name: "Essential only" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/could not be saved in this browser/i);
    expect(screen.getByText(/for this page only/i)).toBeVisible();
    expect(screen.queryByText(/analytics allowed/i)).not.toBeInTheDocument();
    expect(isAnalyticsConsentGranted()).toBe(false);
  });
});

describe("cookie and privacy notices", () => {
  it("describes versioned consent and consent-based collection", () => {
    render(<CookiesPage />);
    expect(screen.getByRole("heading", { name: "Cookie settings" })).toBeVisible();
    expect(screen.getByText(/versioned consent record/i)).toBeVisible();
    expect(screen.getByText(/If you allow analytics/i)).toBeVisible();
    expect(screen.getByText(/does not include your IP address/i)).toBeVisible();
    expect(screen.getByText(/does not use Google Analytics/i)).toBeVisible();
    expect(screen.queryByText(/not active in this release/i)).not.toBeInTheDocument();
    expect(screen.getByText("occasionfun-cookie-consent")).toBeVisible();
    expect(screen.getByText("occasionfun-analytics-visitor-id")).toBeVisible();
    expect(screen.getByText("occasionfun-analytics-withdrawal-blocked")).toBeVisible();
    expect(screen.getByText("occasionfun-analytics-pending-page-view")).toBeVisible();
    expect(screen.getByText("occasionfun-analytics-pending-engagement")).toBeVisible();
    expect(screen.getByText("occasionfun-enquiry-chat")).toBeVisible();
    expect(screen.getByText("occasionfun-enquiry-chat-transcript")).toBeVisible();
    expect(screen.getAllByText(/legal review/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/Aggregate page-view counts are not being collected/i)).toBeVisible();
    expect(screen.getByText(/random visitor reference and a random session reference/i)).toBeVisible();
    expect(screen.getByText(/does not currently write counts/i)).toBeVisible();
    expect(screen.getAllByText(/Reserved for aggregate measurement/i)).toHaveLength(2);
    expect(screen.getAllByText(/not currently written/i)).toHaveLength(2);
    expect(screen.getAllByText(/contains no identifier/i)).toHaveLength(2);
    expect(screen.queryByText(/Stores only the value 1/i)).not.toBeInTheDocument();
  });

  it("does not claim that the contact service stores an IP address for rate limiting", () => {
    render(<PrivacyPage />);
    expect(screen.getByText(/does not store your IP address for analytics/i)).toBeVisible();
    expect(screen.getByText(/If you allow analytics/i)).toBeVisible();
    expect(screen.queryByText(/not active/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/network identifiers used for rate limiting/i)).not.toBeInTheDocument();
    expect(screen.getByText(/Review required/i)).toBeVisible();
    expect(screen.getByText(/random visitor reference and a random session reference/i)).toBeVisible();
    expect(screen.getByText(/does not currently write counts/i)).toBeVisible();
    expect(screen.getByText(/Country is not measured/i)).toBeVisible();
    expect(screen.getByText(/still a draft and needs legal review/i)).toBeVisible();
  });
});

describe("admin cookie settings", () => {
  it("links to the cookie notice", () => {
    render(<AdminPanel health="unconfigured" onSignOut={async () => {}} />);
    const link = screen.getByRole("link", { name: "Cookie settings" });
    expect(link.getAttribute("href")).toMatch(/^\/cookies\/?$/);
  });
});

describe("stage 1 does not add tracking", () => {
  it("keeps analytics calls and identifier generation out of the consent files", () => {
    const sources = [
      "src/lib/consent.ts",
      "src/components/cookies/CookieBanner.tsx",
      "src/components/cookies/CookiePreferences.tsx",
      "src/components/cookies/useConsent.ts",
    ].map((path) => readFileSync(path, "utf8"));
    const combined = sources.join("\n");
    expect(combined).not.toMatch(/sendBeacon|googletagmanager|gtag\(|analytics\/collect|randomUUID/);
    expect(combined).not.toMatch(/\bfetch\s*\(/);
  });
});
