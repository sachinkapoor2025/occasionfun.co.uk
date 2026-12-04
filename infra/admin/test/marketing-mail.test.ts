import { describe, expect, it, vi } from "vitest";
import { handleMarketingMail } from "../src/marketing-mail-handler";
import type { Mailer } from "../src/marketing-mail";
import { createMemoryRateStore, reserveTestSend, TEST_SEND_LIMITS } from "../src/marketing-rate";

const SECRET = "mailbox-secret-value";
const NOW = Date.parse("2026-11-28T12:00:00.000Z");
const LIMITS = { windowMs: 15 * 60 * 1000, perAdmin: 5, perRecipient: 3 };

function mailer(sent: string[] = []): Mailer & { sent: string[] } {
  return {
    sent,
    verify: async () => undefined,
    send: async (settings, message) => {
      expect(settings.host).toBe("secret.example.com");
      sent.push(message.to);
    },
  };
}

const SHARED = {
  host: "secret.example.com",
  port: 465 as const,
  username: "shared-mailbox",
  password: SECRET,
};

function deps(password: string | null, rates = createMemoryRateStore(), mail = mailer()) {
  return {
    readTransport: async () => (password ? { ...SHARED, password } : null),
    rates,
    mail,
    now: () => NOW,
    limits: LIMITS,
  };
}

const send = {
  action: "send-test",
  host: "mail.example.com",
  port: 465,
  username: "marketing",
  fromName: "OccasionFun",
  fromEmail: "news@example.com",
  to: "anyone@example.net",
  actorSub: "admin-sub",
};

describe("test-send limits", () => {
  it("stops an administrator after 5 sends inside the window", async () => {
    const store = createMemoryRateStore();
    const results = [];
    for (let index = 0; index < 6; index += 1) {
      results.push(
        await reserveTestSend(
          store,
          { actor: "admin-sub", recipient: `person${index}@example.net`, nowMs: NOW },
          LIMITS,
        ),
      );
    }
    expect(results.filter((result) => result === "reserved")).toHaveLength(TEST_SEND_LIMITS.perAdmin);
    expect(results[5]).toBe("limited");
  });

  it("stops a recipient after 3 sends even when the administrator still has room", async () => {
    const store = createMemoryRateStore();
    const results = [];
    for (let index = 0; index < 4; index += 1) {
      results.push(
        await reserveTestSend(store, { actor: "admin-sub", recipient: "same@example.net", nowMs: NOW }, LIMITS),
      );
    }
    expect(results).toEqual(["reserved", "reserved", "reserved", "limited"]);
  });

  it("shares the recipient limit across administrators and resets after the window", async () => {
    const store = createMemoryRateStore();
    for (let index = 0; index < 3; index += 1) {
      await reserveTestSend(store, { actor: `admin-${index}`, recipient: "same@example.net", nowMs: NOW }, LIMITS);
    }
    const blocked = await reserveTestSend(
      store,
      { actor: "admin-next", recipient: "same@example.net", nowMs: NOW },
      LIMITS,
    );
    const later = await reserveTestSend(
      store,
      { actor: "admin-next", recipient: "same@example.net", nowMs: NOW + LIMITS.windowMs },
      LIMITS,
    );
    expect(blocked).toBe("limited");
    expect(later).toBe("reserved");
  });

  it("reserves at most the administrator cap under concurrent attempts", async () => {
    const store = createMemoryRateStore();
    const results = await Promise.all(
      Array.from({ length: 8 }, (_unused, index) =>
        reserveTestSend(
          store,
          { actor: "admin-sub", recipient: `person${index}@example.net`, nowMs: NOW },
          LIMITS,
        ),
      ),
    );
    expect(results.filter((result) => result === "reserved")).toHaveLength(5);
    expect(results.filter((result) => result === "limited")).toHaveLength(3);
  });
});

describe("marketing mail handler", () => {
  it("does not count a connection test and does not return the provider failure text", async () => {
    const rates = createMemoryRateStore();
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const mail = mailer();
    mail.verify = async () => {
      const failure = new Error(`535 5.7.8 Authentication failed ${SECRET}`);
      failure.name = "Error";
      throw failure;
    };
    const result = await handleMarketingMail(
      { action: "verify", host: "mail.example.com", port: 465, username: "marketing" },
      deps(SECRET, rates, mail),
    );
    expect(result).toEqual({ ok: false, error: "rejected" });
    expect(JSON.stringify(result)).not.toContain(SECRET);
    expect(JSON.stringify(result)).not.toContain("535");
    expect(info.mock.calls.map((call) => JSON.stringify(call))).not.toEqual(
      expect.arrayContaining([expect.stringContaining(SECRET)]),
    );
    expect(info.mock.calls.map((call) => JSON.stringify(call)).join(" ")).not.toContain("535");
    expect(error).not.toHaveBeenCalled();
    const decision = await reserveTestSend(
      rates,
      { actor: "admin-sub", recipient: "anyone@example.net", nowMs: NOW },
      LIMITS,
    );
    expect(decision).toBe("reserved");
    info.mockRestore();
    error.mockRestore();
  });

  it("reads the stored password for a test send and stops before SMTP once the limit is reached", async () => {
    const sent: string[] = [];
    const mail = mailer(sent);
    const rates = createMemoryRateStore();
    const kit = deps(SECRET, rates, mail);
    for (let index = 0; index < 5; index += 1) {
      const result = await handleMarketingMail({ ...send, to: `person${index}@example.net` }, kit);
      expect(result).toEqual({ ok: true });
    }
    const limited = await handleMarketingMail({ ...send, to: "person6@example.net" }, kit);
    expect(limited).toEqual({ ok: false, error: "rate_limited" });
    expect(sent).toHaveLength(5);
    expect(JSON.stringify(limited)).not.toContain(SECRET);
  });

  it("keeps the reserved slot when SMTP send throws", async () => {
    const rates = createMemoryRateStore();
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const limits = { ...LIMITS, perRecipient: 1 };
    const mail = mailer();
    let reservedBeforeSend = false;
    mail.send = async () => {
      const duringSend = await reserveTestSend(
        rates,
        { actor: "admin-sub", recipient: "anyone@example.net", nowMs: NOW },
        limits,
      );
      reservedBeforeSend = duringSend === "limited";
      const failure = new Error("550 mailbox unavailable");
      failure.name = "Error";
      throw failure;
    };
    const result = await handleMarketingMail(send, { ...deps(SECRET, rates, mail), limits });
    expect(reservedBeforeSend).toBe(true);
    expect(result).toEqual({ ok: false, error: "rejected" });
    expect(JSON.stringify(result)).not.toContain("550");
    const afterwards = await reserveTestSend(
      rates,
      { actor: "admin-sub", recipient: "anyone@example.net", nowMs: NOW },
      limits,
    );
    expect(afterwards).toBe("limited");
    info.mockRestore();
  });

  it("refuses a send command that tries to supply the password", async () => {
    const mail = mailer();
    const result = await handleMarketingMail({ ...send, password: SECRET }, deps(SECRET, createMemoryRateStore(), mail));
    expect(result).toEqual({ ok: false, error: "rejected" });
    expect(mail.sent).toHaveLength(0);
  });

  it("normalises the recipient before applying the recipient limit", async () => {
    const mail = mailer();
    const kit = deps(SECRET, createMemoryRateStore(), mail);
    await handleMarketingMail(send, kit);
    await handleMarketingMail({ ...send, to: "Anyone@Example.net" }, kit);
    await handleMarketingMail({ ...send, to: " anyone@example.net " }, kit);
    const limited = await handleMarketingMail(send, kit);
    expect(limited).toEqual({ ok: false, error: "rate_limited" });
    expect(mail.sent).toEqual(["anyone@example.net", "anyone@example.net", "anyone@example.net"]);
  });

  it("sends the draft subject and HTML for one test address and refuses a password", async () => {
    const sent: { to: string; subject: string; html?: string }[] = [];
    const mail: Mailer & { sent: typeof sent } = {
      sent,
      verify: async () => undefined,
      send: async (_settings, message) => {
        sent.push({ to: message.to, subject: message.subject, html: message.html });
      },
    };
    const command = {
      action: "send-campaign-test",
      host: "mail.example.com",
      port: 465,
      username: "marketing",
      fromName: "OccasionFun",
      fromEmail: "news@example.com",
      to: "tester@example.com",
      actorSub: "admin-sub",
      subject: "Hello Ada",
      html: "<p>Hello Ada</p><script>alert(1)</script>",
      text: "Hello Ada",
    };
    const kit = {
      readTransport: async () => SHARED,
      rates: createMemoryRateStore(),
      mail,
      now: () => NOW,
      limits: LIMITS,
    };
    const refused = await handleMarketingMail({ ...command, password: SECRET }, kit);
    expect(refused).toEqual({ ok: false, error: "rejected" });
    expect(sent).toHaveLength(0);
    const accepted = await handleMarketingMail(command, kit);
    expect(accepted).toEqual({ ok: true });
    expect(sent).toEqual([{ to: "tester@example.com", subject: "[TEST] Hello Ada", html: "<p>Hello Ada</p>" }]);
  });
});
