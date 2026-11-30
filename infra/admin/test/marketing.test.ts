import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { credentialWriter } from "../src/marketing-credential";
import { mailGateway, mailOutcomeFromPayload } from "../src/marketing-gateway";
import { readAllowlistInput, readSenderInput, readSmtpInput, readTestEmailInput } from "../src/marketing-input";
import { campaignRecipientAllowed, campaignSending } from "../src/marketing-policy";
import type { CredentialWriter } from "../src/marketing-credential";
import type { MailGateway } from "../src/marketing-gateway";
import type { MarketingDeps } from "../src/marketing-routes";
import {
  marketingStore,
  publicSettings,
  type AuditEntry,
  type MarketingStore,
  type Sender,
  type StoredSettings,
  type TestSend,
} from "../src/marketing-store";
import { handleAdminApi as api } from "../src/routes";

const SECRET = "mailbox-secret-value";
const REPLACEMENT = "replacement-secret-value";
const SENDER = "11111111-1111-4111-8111-111111111111";

const MARKETING_ROUTES = [
  "GET /marketing/settings",
  "POST /marketing/settings",
  "POST /marketing/settings/test-connection",
  "POST /marketing/settings/test-email",
  "POST /marketing/senders",
  "POST /marketing/senders/{senderId}",
  "POST /marketing/allowlist",
  "GET /marketing/workspace",
  "POST /marketing/workspace",
];

function configured() {
  vi.stubEnv("ENVIRONMENT", "demo");
  vi.stubEnv("COGNITO_REGION", "eu-west-2");
  vi.stubEnv("COGNITO_USER_POOL_ID", "eu-west-2_demoPool");
  vi.stubEnv("COGNITO_CLIENT_ID", "democlient");
}

function event(routeKey: string, extra: Record<string, unknown> = {}, access: "true" | "false" | "missing" = "true") {
  const lambda: Record<string, string> = { sub: "admin-sub" };
  if (access !== "missing") lambda.hasAdmin = access;
  return {
    routeKey,
    requestContext: {
      requestId: "req-marketing",
      authorizer: { lambda },
    },
    ...extra,
  };
}

function memory() {
  let settings: StoredSettings | null = null;
  let secret: string | null = null;
  const senders = new Map<string, Sender>();
  let emails: string[] = [];
  const audit: AuditEntry[] = [];
  const tests: TestSend[] = [];
  const store: MarketingStore = {
    getSettings: async () => settings,
    saveSettings: async (next) => {
      settings = next;
    },
    listSenders: async () => [...senders.values()],
    getSender: async (id) => senders.get(id) ?? null,
    saveSender: async (sender) => {
      senders.set(sender.id, sender);
    },
    deleteSender: async (id) => senders.delete(id),
    getAllowlist: async () => emails,
    saveAllowlist: async (next) => {
      emails = next;
    },
    addAudit: async (entry) => {
      audit.unshift(entry);
    },
    listAudit: async () => audit,
    addTest: async (entry) => {
      tests.push(entry);
    },
  };
  const credentials: CredentialWriter = {
    putPassword: async (password) => {
      secret = password;
    },
  };
  return {
    store,
    credentials,
    audit,
    tests,
    read: () => settings,
    secret: () => secret,
    senders,
  };
}

function deps(
  saved: ReturnType<typeof memory>,
  mail: MailGateway = { verify: async () => "ok", sendTest: async () => "ok" },
): MarketingDeps {
  return {
    store: saved.store,
    credentials: saved.credentials,
    mail,
    now: () => new Date("2026-11-28T12:00:00.000Z"),
    newId: () => SENDER,
  };
}

describe("campaign allowlist policy", () => {
  it("refuses every recipient when the list is empty", () => {
    expect(campaignSending([])).toBe("blocked");
    expect(campaignRecipientAllowed([], "person@example.com")).toBe(false);
  });

  it("allows a listed recipient and refuses everyone else", () => {
    expect(campaignSending(["person@example.com"])).toBe("restricted");
    expect(campaignRecipientAllowed(["person@example.com"], "person@example.com")).toBe(true);
    expect(campaignRecipientAllowed(["person@example.com"], "other@example.com")).toBe(false);
  });

  it("matches case and surrounding whitespace, and ignores duplicate entries", () => {
    expect(campaignRecipientAllowed(["  Person@Example.com "], "person@example.com")).toBe(true);
    expect(campaignRecipientAllowed(["a@example.com", "a@example.com"], "A@Example.com")).toBe(true);
  });

  it("refuses an invalid address even when the list is not empty", () => {
    expect(campaignRecipientAllowed(["person@example.com"], "not-an-email")).toBe(false);
    expect(campaignRecipientAllowed(["not-an-email"], "not-an-email")).toBe(false);
  });

  it("is not called by the marketing request handlers", () => {
    const source = readFileSync(new URL("../src/marketing-routes.ts", import.meta.url), "utf8");
    expect(source).not.toContain("campaignRecipientAllowed");
  });
});

describe("marketing input", () => {
  it("rejects a whitespace-only password and unknown keys", () => {
    expect(readSmtpInput({ host: "mail.example.com", port: 465, username: "marketing", password: "        " })).toBeNull();
    expect(readSmtpInput({ host: "mail.example.com", port: 465, username: "marketing", password: SECRET, extra: true })).toBeNull();
    expect(readSmtpInput({ host: "localhost", port: 465, username: "marketing", password: SECRET })).toBeNull();
    expect(readSmtpInput({ host: "mail.example.com", port: "465", username: "marketing", password: SECRET })).toBeNull();
    expect(readSmtpInput({ host: "mail.example.com", port: 465, username: "marketing" })?.password).toBeNull();
  });

  it("rejects a client-supplied verification status, a bad sender id, and a bad allowlist", () => {
    expect(readSenderInput({ fromName: "News", fromEmail: "news@example.com", verificationStatus: "verified" })).toBeNull();
    expect(readSenderInput({ fromName: "News", fromEmail: "news@example.com", smtpTestStatus: "smtp-accepted" })).toBeNull();
    expect(readTestEmailInput({ to: "not-an-email", senderId: SENDER })).toBeNull();
    expect(readTestEmailInput({ to: "person@example.com", senderId: "not-a-uuid" })).toBeNull();
    expect(readAllowlistInput({ emails: ["not-an-email"] })).toBeNull();
    expect(readAllowlistInput({ emails: ["  Person@Example.com ", "person@example.com"] })).toEqual(["person@example.com"]);
    expect(readAllowlistInput({ emails: ["person@example.com"], extra: true })).toBeNull();
  });
});

describe("marketing settings routes", () => {
  it("stores a replacement password outside the settings record and leaves it out of the response", async () => {
    configured();
    const saved = memory();
    const kit = deps(saved);
    const first = await api(
      event("POST /marketing/settings", {
        body: JSON.stringify({ host: "mail.example.com", port: 465, username: "marketing", password: SECRET }),
      }),
      undefined,
      kit,
    );
    expect(first.statusCode).toBe(200);
    expect(first.body).not.toContain(SECRET);
    expect(saved.secret()).toBe(SECRET);
    expect(saved.read()).not.toHaveProperty("password");
    expect(saved.read()?.passwordSet).toBe(true);
    expect(JSON.stringify(publicSettings(saved.read()))).not.toContain(SECRET);

    const second = await api(
      event("POST /marketing/settings", {
        body: JSON.stringify({ host: "mail.example.com", port: 465, username: "marketing", password: REPLACEMENT }),
      }),
      undefined,
      kit,
    );
    expect(second.statusCode).toBe(200);
    expect(second.body).not.toContain(SECRET);
    expect(second.body).not.toContain(REPLACEMENT);
    expect(saved.secret()).toBe(REPLACEMENT);
    expect(JSON.parse(second.body).settings.passwordSet).toBe(true);
  });

  it("keeps the saved password when a later update omits it", async () => {
    configured();
    const saved = memory();
    const kit = deps(saved);
    await api(
      event("POST /marketing/settings", {
        body: JSON.stringify({ host: "mail.example.com", port: 465, username: "marketing", password: SECRET }),
      }),
      undefined,
      kit,
    );
    const result = await api(
      event("POST /marketing/settings", {
        body: JSON.stringify({ host: "smtp.example.com", port: 587, username: "news" }),
      }),
      undefined,
      kit,
    );
    expect(result.statusCode).toBe(200);
    expect(JSON.parse(result.body).settings).toMatchObject({ host: "smtp.example.com", passwordSet: true });
    expect(result.body).not.toContain(SECRET);
    expect(saved.secret()).toBe(SECRET);
    expect(saved.audit[0]?.target).toBe("password_kept");
  });

  it("verifies a saved mailbox without the admin handler reading the password", async () => {
    configured();
    const saved = memory();
    const seen: unknown[] = [];
    const kit = deps(saved, {
      verify: async (input) => {
        seen.push(input);
        return "ok";
      },
      sendTest: async () => "ok",
    });
    await api(
      event("POST /marketing/settings", {
        body: JSON.stringify({ host: "mail.example.com", port: 465, username: "marketing", password: SECRET }),
      }),
      undefined,
      kit,
    );
    const result = await api(
      event("POST /marketing/settings/test-connection", {
        body: JSON.stringify({ host: "mail.example.com", port: 465, username: "marketing" }),
      }),
      undefined,
      kit,
    );
    expect(result.statusCode).toBe(200);
    expect(seen).toEqual([{ host: "mail.example.com", port: 465, username: "marketing" }]);
    expect(JSON.stringify(seen)).not.toContain(SECRET);
    expect(result.body).not.toContain(SECRET);
  });

  it("refuses the first save when the password is missing", async () => {
    configured();
    const saved = memory();
    const result = await api(
      event("POST /marketing/settings", {
        body: JSON.stringify({ host: "mail.example.com", port: 465, username: "marketing" }),
      }),
      undefined,
      deps(saved),
    );
    expect(result.statusCode).toBe(400);
    expect(saved.secret()).toBeNull();
    expect(saved.read()).toBeNull();
  });

  it("sends a test to an address outside the allowlist and records smtp-accepted", async () => {
    configured();
    const saved = memory();
    const sent: Array<Record<string, unknown>> = [];
    const mail: MailGateway = {
      verify: async () => "ok",
      sendTest: async (input) => {
        sent.push(input);
        return "ok";
      },
    };
    const kit = deps(saved, mail);
    await api(
      event("POST /marketing/settings", {
        body: JSON.stringify({ host: "mail.example.com", port: 465, username: "marketing", password: SECRET }),
      }),
      undefined,
      kit,
    );
    await api(
      event("POST /marketing/senders", { body: JSON.stringify({ fromName: "OccasionFun", fromEmail: "news@example.com" }) }),
      undefined,
      kit,
    );
    await api(event("POST /marketing/allowlist", { body: JSON.stringify({ emails: [] }) }), undefined, kit);
    const result = await api(
      event("POST /marketing/settings/test-email", {
        body: JSON.stringify({ to: "anyone@example.net", senderId: SENDER }),
      }),
      undefined,
      kit,
    );
    expect(result.statusCode).toBe(200);
    expect(sent).toEqual([
      expect.objectContaining({ to: "anyone@example.net", fromEmail: "news@example.com" }),
    ]);
    expect(JSON.stringify(sent)).not.toContain(SECRET);
    expect(result.body).not.toContain(SECRET);
    const body = JSON.parse(result.body);
    expect(body.allowlist.campaignSending).toBe("blocked");
    expect(body.senders[0].smtpTestStatus).toBe("smtp-accepted");
    expect(body.senders[0].smtpAcceptedAt).toBe("2026-11-28T12:00:00.000Z");
    expect(body.senders[0].verificationStatus).toBeUndefined();
    expect(body.tests).toBeUndefined();
    expect(campaignRecipientAllowed([], "anyone@example.net")).toBe(false);
  });

  it("clears smtp-accepted when the sender email changes", async () => {
    configured();
    const saved = memory();
    const kit = deps(saved);
    await api(
      event("POST /marketing/settings", {
        body: JSON.stringify({ host: "mail.example.com", port: 465, username: "marketing", password: SECRET }),
      }),
      undefined,
      kit,
    );
    await api(
      event("POST /marketing/senders", { body: JSON.stringify({ fromName: "OccasionFun", fromEmail: "news@example.com" }) }),
      undefined,
      kit,
    );
    await api(
      event("POST /marketing/settings/test-email", {
        body: JSON.stringify({ to: "anyone@example.net", senderId: SENDER }),
      }),
      undefined,
      kit,
    );
    const result = await api(
      event("POST /marketing/senders/{senderId}", {
        pathParameters: { senderId: SENDER },
        body: JSON.stringify({ fromName: "News", fromEmail: "other@example.com" }),
      }),
      undefined,
      kit,
    );
    expect(result.statusCode).toBe(200);
    expect(JSON.parse(result.body).senders[0]).toMatchObject({
      fromEmail: "other@example.com",
      smtpTestStatus: "untested",
      smtpAcceptedAt: null,
    });
  });

  it("rejects a manual verification status and an invalid sender id", async () => {
    configured();
    const saved = memory();
    const kit = deps(saved);
    const created = await api(
      event("POST /marketing/senders", {
        body: JSON.stringify({ fromName: "News", fromEmail: "news@example.com", verificationStatus: "verified" }),
      }),
      undefined,
      kit,
    );
    expect(created.statusCode).toBe(400);
    const invalidId = await api(
      event("POST /marketing/senders/not-a-uuid", {
        body: JSON.stringify({ fromName: "News", fromEmail: "news@example.com" }),
      }),
      undefined,
      kit,
    );
    expect(invalidId.statusCode).toBe(400);
  });

  it("audits a rate-limited test without sending further details", async () => {
    configured();
    const saved = memory();
    const mail: MailGateway = { verify: async () => "ok", sendTest: async () => "rate_limited" };
    const kit = deps(saved, mail);
    await api(
      event("POST /marketing/settings", {
        body: JSON.stringify({ host: "mail.example.com", port: 465, username: "marketing", password: SECRET }),
      }),
      undefined,
      kit,
    );
    await api(
      event("POST /marketing/senders", { body: JSON.stringify({ fromName: "OccasionFun", fromEmail: "news@example.com" }) }),
      undefined,
      kit,
    );
    const result = await api(
      event("POST /marketing/settings/test-email", {
        body: JSON.stringify({ to: "anyone@example.net", senderId: SENDER }),
      }),
      undefined,
      kit,
    );
    expect(result.statusCode).toBe(429);
    expect(JSON.parse(result.body).error).toBe("rate_limited");
    expect(result.body).not.toContain("535");
    expect(result.body).not.toContain(SECRET);
    expect(saved.audit[0]).toMatchObject({ action: "test_email_limited", outcome: "failed", target: "anyone@example.net" });
    expect(saved.tests).toHaveLength(0);
  });

  it("does not provide a campaign send route", async () => {
    const result = await api(event("POST /marketing/campaigns"));
    expect(result.statusCode).toBe(404);
  });

  it("returns 401 when the admin claim is missing and 403 when it is false", async () => {
    configured();
    for (const routeKey of MARKETING_ROUTES) {
      const missing = await api(event(routeKey, {}, "missing"));
      const denied = await api(event(routeKey, {}, "false"));
      expect(missing.statusCode, routeKey).toBe(401);
      expect(denied.statusCode, routeKey).toBe(403);
    }
  });
});

describe("marketing settings table", () => {
  it("does not write the password onto the settings or audit item", async () => {
    const items = new Map<string, Record<string, unknown>>();
    const store = marketingStore("occasionfun-co-uk-demo-marketing-settings", {
      async get(input) {
        const key = input.Key as { pk: string; sk: string };
        return { Item: items.get(`${key.pk}#${key.sk}`) };
      },
      async put(input) {
        const item = input.Item as Record<string, unknown>;
        items.set(`${item.pk}#${item.sk}`, item);
      },
      async query() {
        return { Items: [...items.values()].filter((item) => item.pk === "AUDIT") };
      },
      async delete() {
        return undefined;
      },
    });
    await store.saveSettings({
      host: "mail.example.com",
      port: 465,
      username: "marketing",
      passwordSet: true,
      updatedAt: "2026-11-28T12:00:00.000Z",
      updatedBy: "admin-sub",
    });
    await store.addAudit({
      at: "2026-11-28T12:00:00.000Z",
      action: "settings_saved",
      outcome: "ok",
      actorSub: "admin-sub",
      target: "password_replaced",
    });
    expect(items.get("SETTINGS#CURRENT")).not.toHaveProperty("password");
    expect(JSON.stringify(publicSettings(await store.getSettings()))).not.toContain(SECRET);
    expect(JSON.stringify(await store.listAudit())).not.toContain(SECRET);
  });

  it("removes a legacy password attribute and does not treat the old verified flag as ownership", async () => {
    const items = new Map<string, Record<string, unknown>>([
      [
        "SETTINGS#CURRENT",
        {
          pk: "SETTINGS",
          sk: "CURRENT",
          host: "mail.example.com",
          port: 465,
          username: "marketing",
          password: SECRET,
          passwordSet: true,
          updatedAt: "2026-11-28T12:00:00.000Z",
          updatedBy: "admin-sub",
        },
      ],
      [
        "SENDER#legacy",
        {
          pk: "SENDER",
          sk: "legacy",
          fromName: "News",
          fromEmail: "news@example.com",
          verificationStatus: "verified",
          verifiedAt: "2026-11-01T00:00:00.000Z",
          updatedAt: "2026-11-01T00:00:00.000Z",
        },
      ],
    ]);
    const store = marketingStore("settings", {
      async get(input) {
        const key = input.Key as { pk: string; sk: string };
        return { Item: items.get(`${key.pk}#${key.sk}`) };
      },
      async put(input) {
        const item = input.Item as Record<string, unknown>;
        items.set(`${item.pk}#${item.sk}`, item);
      },
      async query() {
        return { Items: [] };
      },
      async delete() {
        return undefined;
      },
    });
    const settings = await store.getSettings();
    expect(settings?.passwordSet).toBe(false);
    expect(items.get("SETTINGS#CURRENT")).not.toHaveProperty("password");
    expect(JSON.stringify(settings)).not.toContain(SECRET);
    const sender = await store.getSender("legacy");
    expect(sender?.smtpTestStatus).toBe("smtp-accepted");
    expect(sender?.smtpAcceptedAt).toBe("2026-11-01T00:00:00.000Z");
  });
});

describe("credential writer", () => {
  it("uses PutItem only and hides a provider error that contains the password", async () => {
    const calls: string[] = [];
    const writer = credentialWriter("credentials", async (input) => {
      calls.push(Object.keys(input).sort().join(","));
      const error = new Error(`Conditional check failed for ${SECRET}`);
      error.name = "ValidationException";
      throw error;
    });
    await expect(writer.putPassword(SECRET, "2026-11-28T12:00:00.000Z", "admin-sub")).rejects.toThrow(
      "credential_write_failed",
    );
    await expect(writer.putPassword(SECRET, "2026-11-28T12:00:00.000Z", "admin-sub")).rejects.toMatchObject({
      message: "credential_write_failed",
      name: "ValidationException",
    });
    expect(calls).toEqual(["Item,TableName", "Item,TableName"]);
    expect(JSON.stringify(calls)).not.toContain("Get");
  });
});

describe("mail outcome parsing", () => {
  it("drops a payload that contains a password or a provider message", () => {
    expect(mailOutcomeFromPayload({ ok: false, error: "rejected", password: SECRET })).toBe("rejected");
    expect(mailOutcomeFromPayload({ ok: false, error: "rejected", message: "535 authentication failed" })).toBe(
      "rejected",
    );
    expect(mailOutcomeFromPayload({ ok: false, error: "rate_limited" })).toBe("rate_limited");
    expect(mailOutcomeFromPayload({ ok: true })).toBe("ok");
  });

  it("does not read a Lambda error payload", async () => {
    const gateway = mailGateway(async () => ({
      FunctionError: "Unhandled",
      Payload: Buffer.from(JSON.stringify({ errorMessage: `535 ${SECRET}` })),
    }));
    const result = await gateway.verify({
      host: "mail.example.com",
      port: 465,
      username: "marketing",
      password: SECRET,
    });
    expect(result).toBe("rejected");
  });
});
