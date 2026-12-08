/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ANALYTICS_SESSION_ID_KEY,
  ANALYTICS_VISITOR_ID_KEY,
  CONSENT_STORAGE_KEY,
  WITHDRAWAL_BLOCK_KEY,
  createConsentRecord,
  isAnalyticsConsentGranted,
  parseConsent,
  resetConsentSession,
  saveConsent,
  subscribeConsent,
  withdrawAnalytics,
} from "../src/lib/consent";

const NOW = new Date("2026-11-24T10:30:00.000Z");

afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  resetConsentSession();
  vi.restoreAllMocks();
});

function store(value: unknown) {
  localStorage.setItem(CONSENT_STORAGE_KEY, typeof value === "string" ? value : JSON.stringify(value));
}

describe("consent validation", () => {
  it("accepts essential-only consent and does not grant analytics", () => {
    const record = createConsentRecord("essential", NOW);
    expect(parseConsent(JSON.stringify(record))).toEqual({ ok: true, record });
    store(record);
    expect(isAnalyticsConsentGranted()).toBe(false);
  });

  it("accepts analytics consent only when every version-1 rule matches", () => {
    const record = createConsentRecord("all", NOW);
    expect(record).toEqual({
      version: 1,
      value: "all",
      categories: { essential: true, analytics: true },
      updatedAt: "2026-11-24T10:30:00.000Z",
    });
    store(record);
    expect(isAnalyticsConsentGranted()).toBe(true);
  });

  it("treats missing consent as no analytics consent", () => {
    expect(parseConsent(null)).toEqual({ ok: false, reason: "missing" });
    expect(isAnalyticsConsentGranted()).toBe(false);
  });

  it("does not migrate or accept legacy consent without a version", () => {
    const legacy = { value: "all", updatedAt: NOW.toISOString() };
    expect(parseConsent(JSON.stringify(legacy))).toEqual({ ok: false, reason: "legacy" });
    store(legacy);
    expect(isAnalyticsConsentGranted()).toBe(false);
  });

  it("rejects version 0", () => {
    store({
      version: 0,
      value: "all",
      categories: { essential: true, analytics: true },
      updatedAt: NOW.toISOString(),
    });
    expect(parseConsent(localStorage.getItem(CONSENT_STORAGE_KEY))).toEqual({
      ok: false,
      reason: "invalid",
    });
    expect(isAnalyticsConsentGranted()).toBe(false);
  });

  it("rejects an unsupported future version", () => {
    store({
      version: 2,
      value: "all",
      categories: { essential: true, analytics: true },
      updatedAt: NOW.toISOString(),
    });
    expect(parseConsent(localStorage.getItem(CONSENT_STORAGE_KEY)).ok).toBe(false);
    expect(isAnalyticsConsentGranted()).toBe(false);
  });

  it("rejects invalid JSON, plain strings, and arrays", () => {
    localStorage.setItem(CONSENT_STORAGE_KEY, "{");
    expect(parseConsent("{")).toEqual({ ok: false, reason: "invalid" });
    expect(parseConsent("all")).toEqual({ ok: false, reason: "invalid" });
    expect(parseConsent(JSON.stringify("all"))).toEqual({ ok: false, reason: "invalid" });
    expect(parseConsent(JSON.stringify(["all"]))).toEqual({ ok: false, reason: "invalid" });
    expect(isAnalyticsConsentGranted()).toBe(false);
  });

  it("rejects missing categories, a false essential category, and a mismatched analytics flag", () => {
    const base = {
      version: 1,
      value: "all",
      updatedAt: NOW.toISOString(),
    };
    expect(parseConsent(JSON.stringify(base)).ok).toBe(false);
    expect(
      parseConsent(
        JSON.stringify({
          ...base,
          categories: { essential: false, analytics: true },
        }),
      ).ok,
    ).toBe(false);
    expect(
      parseConsent(
        JSON.stringify({
          ...base,
          categories: { essential: true, analytics: false },
        }),
      ).ok,
    ).toBe(false);
    store({
      ...base,
      categories: { essential: true, analytics: false },
    });
    expect(isAnalyticsConsentGranted()).toBe(false);
  });

  it("rejects a missing or invalid timestamp", () => {
    const categories = { essential: true, analytics: true };
    expect(parseConsent(JSON.stringify({ version: 1, value: "all", categories })).ok).toBe(false);
    expect(
      parseConsent(
        JSON.stringify({ version: 1, value: "all", categories, updatedAt: "24 November 2026" }),
      ).ok,
    ).toBe(false);
    expect(
      parseConsent(
        JSON.stringify({ version: 1, value: "all", categories, updatedAt: "2026-11-24" }),
      ).ok,
    ).toBe(false);
  });

  it("treats a localStorage read failure as no analytics consent", () => {
    store(createConsentRecord("all", NOW));
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(isAnalyticsConsentGranted()).toBe(false);
  });
});

describe("consent storage", () => {
  it("saves a version-1 choice", () => {
    const saved = saveConsent("all", NOW);
    expect(saved).toEqual({ ok: true, record: createConsentRecord("all", NOW) });
    expect(JSON.parse(localStorage.getItem(CONSENT_STORAGE_KEY) ?? "")).toEqual(
      createConsentRecord("all", NOW),
    );
  });

  it("does not grant analytics when the write fails", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    const saved = saveConsent("all", NOW);
    expect(saved).toEqual({ ok: false, error: "save-failed" });
    expect(localStorage.getItem(CONSENT_STORAGE_KEY)).toBeNull();
    expect(isAnalyticsConsentGranted()).toBe(false);
  });

  it("withdraws analytics, removes reserved ids, and keeps unrelated storage", () => {
    saveConsent("all", NOW);
    localStorage.setItem(ANALYTICS_VISITOR_ID_KEY, "visitor-to-remove");
    localStorage.setItem("site-theme", "keep-local");
    localStorage.setItem("CognitoIdentityServiceProvider.example.clockDrift", "0");
    sessionStorage.setItem(ANALYTICS_SESSION_ID_KEY, "session-to-remove");
    sessionStorage.setItem("occasionfun-measure-dedup", "00000000-0000-4000-8000-000000000001");
    sessionStorage.setItem("occasionfun-aggregate-landing", "1");
    sessionStorage.setItem("admin-note", "keep-session");
    sessionStorage.setItem(
      "CognitoIdentityServiceProvider.example.accessToken",
      "admin-access-token",
    );

    const removed: string[] = [];
    const rawRemove = Storage.prototype.removeItem;
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(function (this: Storage, key: string) {
      removed.push(key);
      return rawRemove.call(this, key);
    });

    const withdrawn = withdrawAnalytics(new Date("2026-11-24T11:00:00.000Z"));
    expect(withdrawn.ok).toBe(true);
    if (withdrawn.ok) {
      expect(withdrawn.record.value).toBe("essential");
      expect(withdrawn.record.categories).toEqual({ essential: true, analytics: false });
      expect(withdrawn.record.version).toBe(1);
    }
    expect(isAnalyticsConsentGranted()).toBe(false);
    expect(localStorage.getItem(ANALYTICS_VISITOR_ID_KEY)).toBeNull();
    expect(sessionStorage.getItem(ANALYTICS_SESSION_ID_KEY)).toBeNull();
    expect(sessionStorage.getItem("occasionfun-measure-dedup")).toBeNull();
    expect(sessionStorage.getItem("occasionfun-aggregate-landing")).toBeNull();
    expect(localStorage.getItem("site-theme")).toBe("keep-local");
    expect(localStorage.getItem("CognitoIdentityServiceProvider.example.clockDrift")).toBe("0");
    expect(sessionStorage.getItem("admin-note")).toBe("keep-session");
    expect(sessionStorage.getItem("CognitoIdentityServiceProvider.example.accessToken")).toBe(
      "admin-access-token",
    );
    expect(removed.sort()).toEqual(
      [
        ANALYTICS_SESSION_ID_KEY,
        ANALYTICS_VISITOR_ID_KEY,
        "occasionfun-measure-dedup",
        "occasionfun-aggregate-landing",
        WITHDRAWAL_BLOCK_KEY,
      ].sort(),
    );
    expect(localStorage.getItem(WITHDRAWAL_BLOCK_KEY)).toBeNull();
  });

  it("does not claim withdrawal succeeded when the write fails", () => {
    saveConsent("all", NOW);
    localStorage.setItem(ANALYTICS_VISITOR_ID_KEY, "visitor-stays");
    sessionStorage.setItem(ANALYTICS_SESSION_ID_KEY, "session-stays");
    const rawSet = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      if (key === CONSENT_STORAGE_KEY) throw new Error("quota");
      return rawSet.call(this, key, value);
    });

    const withdrawn = withdrawAnalytics(NOW);
    expect(withdrawn).toEqual({ ok: false, error: "withdraw-failed" });
    expect(JSON.parse(localStorage.getItem(CONSENT_STORAGE_KEY) ?? "").value).toBe("all");
    expect(localStorage.getItem(ANALYTICS_VISITOR_ID_KEY)).toBe("visitor-stays");
    expect(sessionStorage.getItem(ANALYTICS_SESSION_ID_KEY)).toBe("session-stays");
    expect(isAnalyticsConsentGranted()).toBe(false);
  });

  it("does not create analytics identifiers when consent is saved", () => {
    saveConsent("all", NOW);
    saveConsent("essential", NOW);
    expect(localStorage.getItem(ANALYTICS_VISITOR_ID_KEY)).toBeNull();
    expect(sessionStorage.getItem(ANALYTICS_SESSION_ID_KEY)).toBeNull();
  });
});

describe("persistent withdrawal block", () => {
  function failConsentWrite() {
    const rawSet = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      if (key === CONSENT_STORAGE_KEY) throw new Error("quota");
      return rawSet.call(this, key, value);
    });
  }

  it("keeps analytics disabled after a module reload when the block flag is saved", async () => {
    const original = createConsentRecord("all", NOW);
    saveConsent("all", NOW);
    failConsentWrite();

    expect(withdrawAnalytics(new Date("2026-11-24T11:00:00.000Z"))).toEqual({
      ok: false,
      error: "withdraw-failed",
    });
    expect(localStorage.getItem(WITHDRAWAL_BLOCK_KEY)).toBe("1");
    expect(JSON.parse(localStorage.getItem(CONSENT_STORAGE_KEY) ?? "")).toEqual(original);
    expect(isAnalyticsConsentGranted()).toBe(false);

    vi.restoreAllMocks();
    vi.resetModules();
    const reloaded = await import("../src/lib/consent");
    expect(reloaded.isAnalyticsConsentGranted()).toBe(false);
    expect(JSON.parse(localStorage.getItem(reloaded.CONSENT_STORAGE_KEY) ?? "")).toEqual(original);
  });

  it("does not promise persistence when the block flag cannot be saved", () => {
    saveConsent("all", NOW);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });

    // Both the essential-only record and the withdrawal flag are refused.
    // The current page stays closed. A later load cannot see a block that was never stored.
    expect(withdrawAnalytics(NOW)).toEqual({ ok: false, error: "withdraw-unpersisted" });
    expect(isAnalyticsConsentGranted()).toBe(false);
    expect(localStorage.getItem(WITHDRAWAL_BLOCK_KEY)).toBeNull();
    expect(JSON.parse(localStorage.getItem(CONSENT_STORAGE_KEY) ?? "").value).toBe("all");

    vi.restoreAllMocks();
    resetConsentSession();
    expect(isAnalyticsConsentGranted()).toBe(true);
  });

  it("removes the block flag on a verified essential withdrawal and stays disabled after reload", async () => {
    saveConsent("all", NOW);
    localStorage.setItem(WITHDRAWAL_BLOCK_KEY, "1");
    const withdrawn = withdrawAnalytics(new Date("2026-11-24T12:00:00.000Z"));
    expect(withdrawn.ok).toBe(true);
    if (withdrawn.ok) expect(withdrawn.record.value).toBe("essential");
    expect(localStorage.getItem(WITHDRAWAL_BLOCK_KEY)).toBeNull();
    expect(JSON.parse(localStorage.getItem(CONSENT_STORAGE_KEY) ?? "").value).toBe("essential");

    vi.resetModules();
    const reloaded = await import("../src/lib/consent");
    expect(reloaded.isAnalyticsConsentGranted()).toBe(false);
  });

  it("removes the block only after the new analytics record is verified", () => {
    localStorage.setItem(WITHDRAWAL_BLOCK_KEY, "1");
    const operations: string[] = [];
    const rawSet = Storage.prototype.setItem;
    const rawRemove = Storage.prototype.removeItem;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      operations.push(`set:${key}`);
      const written = rawSet.call(this, key, value);
      if (key === CONSENT_STORAGE_KEY) {
        expect(localStorage.getItem(WITHDRAWAL_BLOCK_KEY)).toBe("1");
        expect(isAnalyticsConsentGranted()).toBe(false);
      }
      return written;
    });
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(function (this: Storage, key: string) {
      operations.push(`remove:${key}`);
      return rawRemove.call(this, key);
    });

    const saved = saveConsent("all", new Date("2026-11-24T13:00:00.000Z"));
    expect(saved.ok).toBe(true);
    const wroteConsent = operations.indexOf(`set:${CONSENT_STORAGE_KEY}`);
    const removedBlock = operations.indexOf(`remove:${WITHDRAWAL_BLOCK_KEY}`);
    expect(wroteConsent).toBeGreaterThanOrEqual(0);
    expect(removedBlock).toBeGreaterThan(wroteConsent);
    expect(localStorage.getItem(WITHDRAWAL_BLOCK_KEY)).toBeNull();
    expect(isAnalyticsConsentGranted()).toBe(true);
  });

  it("keeps an existing block when a later consent save fails", () => {
    localStorage.setItem(WITHDRAWAL_BLOCK_KEY, "1");
    saveConsent("all", NOW);
    expect(localStorage.getItem(WITHDRAWAL_BLOCK_KEY)).toBeNull();
    localStorage.setItem(WITHDRAWAL_BLOCK_KEY, "1");
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    const removed = vi.spyOn(Storage.prototype, "removeItem");

    expect(saveConsent("all", new Date("2026-11-24T14:00:00.000Z")).ok).toBe(false);
    expect(removed).not.toHaveBeenCalled();
    expect(localStorage.getItem(WITHDRAWAL_BLOCK_KEY)).toBe("1");
    expect(isAnalyticsConsentGranted()).toBe(false);
  });

  it("updates other tabs from the consent record and the withdrawal flag", () => {
    saveConsent("all", NOW);
    const stop = subscribeConsent(() => {});
    localStorage.setItem(WITHDRAWAL_BLOCK_KEY, "1");
    window.dispatchEvent(new StorageEvent("storage", { key: WITHDRAWAL_BLOCK_KEY }));
    expect(isAnalyticsConsentGranted()).toBe(false);

    const replacement = createConsentRecord("all", new Date("2026-11-24T15:00:00.000Z"));
    localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify(replacement));
    localStorage.removeItem(WITHDRAWAL_BLOCK_KEY);
    window.dispatchEvent(new StorageEvent("storage", { key: CONSENT_STORAGE_KEY }));
    window.dispatchEvent(new StorageEvent("storage", { key: WITHDRAWAL_BLOCK_KEY }));
    expect(isAnalyticsConsentGranted()).toBe(true);
    stop();
  });

  it("keeps analytics disabled when the saved choice cannot clear the withdrawal flag", async () => {
    localStorage.setItem(WITHDRAWAL_BLOCK_KEY, "1");
    const rawRemove = Storage.prototype.removeItem;
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(function (this: Storage, key: string) {
      if (key === WITHDRAWAL_BLOCK_KEY) throw new Error("quota");
      return rawRemove.call(this, key);
    });

    const savedAt = new Date("2026-11-24T16:00:00.000Z");
    expect(saveConsent("all", savedAt)).toEqual({ ok: false, error: "save-incomplete" });
    expect(JSON.parse(localStorage.getItem(CONSENT_STORAGE_KEY) ?? "")).toEqual(
      createConsentRecord("all", savedAt),
    );
    expect(localStorage.getItem(WITHDRAWAL_BLOCK_KEY)).toBe("1");
    expect(isAnalyticsConsentGranted()).toBe(false);

    vi.restoreAllMocks();
    vi.resetModules();
    const reloaded = await import("../src/lib/consent");
    expect(reloaded.isAnalyticsConsentGranted()).toBe(false);
    expect(localStorage.getItem(reloaded.WITHDRAWAL_BLOCK_KEY)).toBe("1");

    const recovered = reloaded.saveConsent("all", new Date("2026-11-24T17:00:00.000Z"));
    expect(recovered.ok).toBe(true);
    expect(localStorage.getItem(reloaded.WITHDRAWAL_BLOCK_KEY)).toBeNull();
    expect(reloaded.isAnalyticsConsentGranted()).toBe(true);
  });

  it("does not let a storage event lift an in-memory block without a new verified consent", () => {
    saveConsent("all", NOW);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    expect(withdrawAnalytics(NOW)).toEqual({ ok: false, error: "withdraw-unpersisted" });
    vi.restoreAllMocks();

    const stop = subscribeConsent(() => {});
    window.dispatchEvent(new StorageEvent("storage", { key: CONSENT_STORAGE_KEY }));
    expect(isAnalyticsConsentGranted()).toBe(false);
    expect(JSON.parse(localStorage.getItem(CONSENT_STORAGE_KEY) ?? "").value).toBe("all");
    stop();
  });
});
