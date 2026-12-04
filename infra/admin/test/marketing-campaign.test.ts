import { describe, expect, it, vi } from "vitest";
import { createMemoryCatalog } from "../src/marketing-catalog";
import {
  archiveContact,
  changeCampaign,
  createContact,
  duplicateCampaign,
  eligibleContacts,
  enqueueDue,
  exportContacts,
  importContacts,
  processDelivery,
  saveCampaign,
  scheduleCampaign,
  sendCampaignNow,
  searchContacts,
  unsubscribeContact,
  updateContact,
  type SendMessage,
} from "../src/marketing-engine";
import { csvCell, isAuthenticationSmtp, isPermanentSmtp, isTransientSmtp, parseCsv, personalise, sanitizeHtml } from "../src/marketing-domain";
import { handleAdminApi as api } from "../src/routes";
import { publicUnsubscribe, workspaceApi, type WorkspaceDeps } from "../src/marketing-workspace";

const html = "<p>Hello {{firstName}}</p><p><a href=\"{{unsubscribeUrl}}\">Unsubscribe</a></p>";
const text = "Hello {{firstName}}\n{{unsubscribeUrl}}";

function ids(now = "2026-11-28T12:00:00.000Z") {
  let n = 0;
  return {
    now: new Date(now),
    newId: () => `id-${n++}`,
    token: () => "ab".repeat(32),
  };
}

async function granted(catalog = createMemoryCatalog()) {
  const contact = await createContact(
    catalog,
    { email: "Ada@Example.com", firstName: "Ada", lastName: "Lovelace", tags: ["vip"], consentStatus: "granted", consentSource: "web-form" },
    ids(),
    "admin",
  );
  if (contact === "invalid") throw new Error("contact");
  return { catalog, contact };
}

function campaignInput(extra: Record<string, unknown> = {}) {
  return {
    name: "November note",
    subject: "Hello",
    senderName: "OccasionFun",
    senderEmail: "news@example.com",
    replyTo: "reply@example.com",
    html,
    text,
    criteria: { mode: "all", tags: [], segmentId: null, excludeTags: [], excludeEmails: [] },
    ...extra,
  };
}

describe("marketing contacts and consent", () => {
  it("creates, updates, searches and archives a contact", async () => {
    const { catalog, contact } = await granted();
    expect(contact.email).toBe("ada@example.com");
    expect(contact.unsubscribeToken).not.toBe(contact.id);
    const updated = await updateContact(catalog, contact.id, { firstName: "Augusta" }, ids("2026-11-28T12:05:00.000Z"), "admin");
    expect(updated).toMatchObject({ firstName: "Augusta" });
    expect(await searchContacts(catalog, { text: "augusta", tag: "vip", status: "subscribed", consent: "granted" })).toHaveLength(1);
    expect(await archiveContact(catalog, contact.id, ids("2026-11-28T12:06:00.000Z"), "admin")).toBe("ok");
    expect((await catalog.getContact(contact.id))?.subscriptionStatus).toBe("archived");
  });

  it("rejects an invalid CSV, skips duplicates, and does not treat a row without consent as eligible", async () => {
    const catalog = createMemoryCatalog();
    const summary = await importContacts(
      catalog,
      "email,firstName,lastName,tags,consent\nada@example.com,Ada,Lovelace,vip,granted\nada@example.com,Ada,Lovelace,vip,granted\nnot-an-email,A,B,vip,granted\nbea@example.com,Bea,Smith,vip,unknown\n",
      ids(),
      "admin",
    );
    expect(summary).toMatchObject({ imported: 2, duplicate: 1, invalid: 1 });
    const eligible = await eligibleContacts(catalog, { mode: "tags", tags: ["vip"], segmentId: null, excludeTags: [], excludeEmails: [] });
    expect(eligible.map((contact) => contact.email)).toEqual(["ada@example.com"]);
    expect(parseCsv("x".repeat(256_001))).toBe("too_large");
  });

  it("prefixes exported spreadsheet formulas", async () => {
    const catalog = createMemoryCatalog();
    await createContact(
      catalog,
      { email: "ada@example.com", firstName: "=cmd", lastName: "Lovelace", tags: [], consentStatus: "granted", consentSource: "desk" },
      ids(),
      "admin",
    );
    expect(csvCell("=cmd")).toBe("'=cmd");
    expect(await exportContacts(catalog, null)).toContain("'=cmd");
  });

  it("keeps an unsubscribed contact locked and suppressed", async () => {
    const { catalog, contact } = await granted();
    expect(await unsubscribeContact(catalog, contact.unsubscribeToken, ids("2026-11-28T13:00:00.000Z"))).toBe("ok");
    expect(await unsubscribeContact(catalog, contact.unsubscribeToken, ids("2026-11-28T13:01:00.000Z"))).toBe("ok");
    expect(await updateContact(catalog, contact.id, { firstName: "Again" }, ids("2026-11-28T13:02:00.000Z"), "admin")).toBe("locked");
    expect(await catalog.suppressedEmails()).toContain("ada@example.com");
    expect(await eligibleContacts(catalog, { mode: "all", tags: [], segmentId: null, excludeTags: [], excludeEmails: [] })).toHaveLength(0);
  });
});

describe("marketing campaigns and delivery", () => {
  it("sanitises HTML, personalises the first name, and freezes an active campaign", async () => {
    expect(sanitizeHtml("<p onclick=\"alert(1)\">Hi</p><script>alert(1)</script><iframe src=\"https://evil\"></iframe>")).toBe("<p>Hi</p>");
    expect(personalise("Hello {{firstName}}", { firstName: "<Ada>", lastName: "", email: "a@b.co", unsubscribeUrl: "https://example.com/u/abc" })).toBe(
      "Hello &lt;Ada&gt;",
    );
    const { catalog } = await granted();
    const draft = await saveCampaign(catalog, campaignInput(), ids(), "admin");
    if (typeof draft === "string") throw new Error(draft);
    const scheduled = await scheduleCampaign(catalog, draft.id, "2026-11-28T18:00:00.000Z", ids("2026-11-28T12:10:00.000Z"), "admin", "https://demo.example.com");
    expect(scheduled).toMatchObject({ status: "SCHEDULED" });
    const queue: SendMessage[] = [];
    await enqueueDue(catalog, ids("2026-11-28T18:00:01.000Z"), { async send(message) { queue.push(message); } }, "https://demo.example.com");
    expect(queue).toHaveLength(1);
    expect(await saveCampaign(catalog, { id: draft.id, subject: "Changed" }, ids("2026-11-28T18:01:00.000Z"), "admin")).toBe("locked");
    const copy = await duplicateCampaign(catalog, draft.id, ids("2026-11-28T18:02:00.000Z"), "admin");
    expect(copy).toMatchObject({ status: "DRAFT" });
  });

  it("sends once under two workers and retries only transient SMTP failures", async () => {
    const { catalog, contact } = await granted();
    const draft = await saveCampaign(catalog, campaignInput(), ids(), "admin");
    if (typeof draft === "string") throw new Error(draft);
    await scheduleCampaign(catalog, draft.id, "2026-11-28T18:00:00.000Z", ids("2026-11-28T12:10:00.000Z"), "admin", "https://demo.example.com");
    await enqueueDue(catalog, ids("2026-11-28T18:00:01.000Z"), { async send() {} }, "https://demo.example.com");
    const message = { campaignId: draft.id, email: contact.email, idempotencyKey: `${draft.id}#${contact.email}` };
    let sends = 0;
    const sender = { async send() { sends += 1; } };
    const first = processDelivery(catalog, message, ids("2026-11-28T18:00:02.000Z"), sender, {
      publicBaseUrl: "https://demo.example.com",
      claimToken: "worker-a",
    });
    const second = processDelivery(catalog, message, ids("2026-11-28T18:00:02.000Z"), sender, {
      publicBaseUrl: "https://demo.example.com",
      claimToken: "worker-b",
    });
    expect(await Promise.all([first, second])).toEqual(["acked", "acked"]);
    expect(sends).toBe(1);
    expect((await catalog.getRecipient(draft.id, contact.email))?.state).toBe("ACCEPTED_BY_SMTP");

    const again = createMemoryCatalog();
    const other = await granted(again);
    const next = await saveCampaign(again, campaignInput(), ids(), "admin");
    if (typeof next === "string") throw new Error(next);
    await scheduleCampaign(again, next.id, "2026-11-28T18:00:00.000Z", ids("2026-11-28T12:10:00.000Z"), "admin", "https://demo.example.com");
    await enqueueDue(again, ids("2026-11-28T18:00:01.000Z"), { async send() {} }, "https://demo.example.com");
    const retryMessage = { campaignId: next.id, email: other.contact.email, idempotencyKey: `${next.id}#${other.contact.email}` };
    const transient = await processDelivery(
      again,
      retryMessage,
      ids("2026-11-28T18:00:02.000Z"),
      { async send() { throw Object.assign(new Error("busy"), { responseCode: 450 }); } },
      { publicBaseUrl: "https://demo.example.com", claimToken: "worker-a" },
    );
    expect(transient).toBe("retry");
    expect((await again.getRecipient(next.id, other.contact.email))?.state).toBe("QUEUED");
    const permanent = await processDelivery(
      again,
      retryMessage,
      ids("2026-11-28T18:00:03.000Z"),
      { async send() { throw Object.assign(new Error("missing"), { responseCode: 550 }); } },
      { publicBaseUrl: "https://demo.example.com", claimToken: "worker-b" },
    );
    expect(permanent).toBe("acked");
    expect((await again.getRecipient(next.id, other.contact.email))?.state).toBe("FAILED");
    expect(isTransientSmtp({ responseCode: 450 })).toBe(true);
    expect(isPermanentSmtp({ responseCode: 550 })).toBe(true);
  });

  it("pauses, resumes and cancels without sending a paused recipient", async () => {
    const { catalog, contact } = await granted();
    const draft = await saveCampaign(catalog, campaignInput(), ids(), "admin");
    if (typeof draft === "string") throw new Error(draft);
    await scheduleCampaign(catalog, draft.id, "2026-11-28T18:00:00.000Z", ids("2026-11-28T12:10:00.000Z"), "admin", "https://demo.example.com");
    const queued: SendMessage[] = [];
    await enqueueDue(catalog, ids("2026-11-28T18:00:01.000Z"), { async send(message) { queued.push(message); } }, "https://demo.example.com");
    await changeCampaign(catalog, draft.id, "PAUSED", ids("2026-11-28T18:00:02.000Z"), "admin");
    let sends = 0;
    const paused = await processDelivery(
      catalog,
      queued[0],
      ids("2026-11-28T18:00:03.000Z"),
      { async send() { sends += 1; } },
      { publicBaseUrl: "https://demo.example.com", claimToken: "worker-a" },
    );
    expect(paused).toBe("acked");
    expect(sends).toBe(0);
    await changeCampaign(catalog, draft.id, "QUEUED", ids("2026-11-28T18:00:04.000Z"), "admin");
    await enqueueDue(catalog, ids("2026-11-28T18:00:05.000Z"), { async send() {} }, "https://demo.example.com");
    await processDelivery(catalog, queued[0], ids("2026-11-28T18:00:06.000Z"), { async send() { sends += 1; } }, {
      publicBaseUrl: "https://demo.example.com",
      claimToken: "worker-b",
    });
    expect(sends).toBe(1);
    expect((await catalog.getCampaign(draft.id))?.stats.acceptedBySmtp).toBe(1);
    const second = await saveCampaign(catalog, campaignInput({ name: "Other" }), { ...ids(), newId: () => "other" }, "admin");
    if (typeof second === "string") throw new Error(second);
    await scheduleCampaign(catalog, second.id, "2026-11-28T19:00:00.000Z", ids("2026-11-28T12:20:00.000Z"), "admin", "https://demo.example.com");
    await enqueueDue(catalog, ids("2026-11-28T19:00:01.000Z"), { async send() {} }, "https://demo.example.com");
    await changeCampaign(catalog, second.id, "CANCELLED", ids("2026-11-28T19:00:02.000Z"), "admin");
    expect((await catalog.getRecipient(second.id, contact.email))?.state).toBe("CANCELLED");
  });

  it("skips a snapshotted recipient who unsubscribes before the worker sends", async () => {
    const { catalog, contact } = await granted();
    const draft = await saveCampaign(catalog, campaignInput(), ids(), "admin");
    if (typeof draft === "string") throw new Error(draft);
    await scheduleCampaign(catalog, draft.id, "2026-11-28T18:00:00.000Z", ids("2026-11-28T12:10:00.000Z"), "admin", "https://demo.example.com");
    const queued: SendMessage[] = [];
    await enqueueDue(catalog, ids("2026-11-28T18:00:01.000Z"), { async send(message) { queued.push(message); } }, "https://demo.example.com");
    await unsubscribeContact(catalog, contact.unsubscribeToken, ids("2026-11-28T18:00:02.000Z"));
    let sends = 0;
    const result = await processDelivery(
      catalog,
      queued[0],
      ids("2026-11-28T18:00:03.000Z"),
      { async send() { sends += 1; } },
      { publicBaseUrl: "https://demo.example.com", claimToken: "worker-a" },
    );
    expect(result).toBe("acked");
    expect(sends).toBe(0);
    expect((await catalog.getRecipient(draft.id, contact.email))?.state).toBe("SKIPPED");
  });

  it("requeues a recipient left PROCESSING by a worker that stopped", async () => {
    const { catalog, contact } = await granted();
    const draft = await saveCampaign(catalog, campaignInput(), ids(), "admin");
    if (typeof draft === "string") throw new Error(draft);
    await scheduleCampaign(catalog, draft.id, "2026-11-28T18:00:00.000Z", ids("2026-11-28T12:10:00.000Z"), "admin", "https://demo.example.com");
    await enqueueDue(catalog, ids("2026-11-28T18:00:01.000Z"), { async send() {} }, "https://demo.example.com");
    expect(await catalog.claimRecipient(draft.id, contact.email, "crashed-worker", "2026-11-28T18:00:02.000Z")).not.toBeNull();
    const recovered: SendMessage[] = [];
    await enqueueDue(
      catalog,
      ids("2026-11-28T18:05:00.000Z"),
      { async send(message) { recovered.push(message); } },
      "https://demo.example.com",
    );
    expect((await catalog.getRecipient(draft.id, contact.email))?.state).toBe("QUEUED");
    expect(recovered.map((message) => message.email)).toContain(contact.email);
  });

  it("does not start the same scheduled campaign twice", async () => {
    const { catalog } = await granted();
    const draft = await saveCampaign(catalog, campaignInput(), ids(), "admin");
    if (typeof draft === "string") throw new Error(draft);
    await scheduleCampaign(catalog, draft.id, "2026-11-28T18:00:00.000Z", ids("2026-11-28T12:10:00.000Z"), "admin", "https://demo.example.com");
    const queue: SendMessage[] = [];
    const queueApi = { async send(message: SendMessage) { queue.push(message); } };
    const [first, second] = await Promise.all([
      enqueueDue(catalog, ids("2026-11-28T18:00:01.000Z"), queueApi, "https://demo.example.com"),
      enqueueDue(catalog, ids("2026-11-28T18:00:01.000Z"), queueApi, "https://demo.example.com"),
    ]);
    expect(first.length + second.length).toBe(1);
    expect(queue).toHaveLength(1);
  });

  it("does not add another queue message on the next scheduler pass", async () => {
    const { catalog } = await granted();
    const draft = await saveCampaign(catalog, campaignInput(), ids(), "admin");
    if (typeof draft === "string") throw new Error(draft);
    await scheduleCampaign(catalog, draft.id, "2026-11-28T18:00:00.000Z", ids("2026-11-28T12:10:00.000Z"), "admin", "https://demo.example.com");
    const queue: SendMessage[] = [];
    const queueApi = { async send(message: SendMessage) { queue.push(message); } };
    await enqueueDue(catalog, ids("2026-11-28T18:00:01.000Z"), queueApi, "https://demo.example.com");
    await enqueueDue(catalog, ids("2026-11-28T18:01:01.000Z"), queueApi, "https://demo.example.com");
    expect(queue).toHaveLength(1);
  });

  it("asks the scheduler to send a draft now and falls back when the first name is blank", async () => {
    expect(personalise("Hello {{firstName}}", { firstName: "  ", lastName: "", email: "a@b.co", unsubscribeUrl: "https://example.com/u/abc" })).toBe("Hello there");
    const { catalog } = await granted();
    const draft = await saveCampaign(catalog, campaignInput(), ids(), "admin");
    if (typeof draft === "string") throw new Error(draft);
    const queued = await sendCampaignNow(catalog, draft.id, ids("2026-11-28T12:30:00.000Z"), "admin", "https://demo.example.com");
    expect(queued).toMatchObject({ status: "SCHEDULED", scheduledAt: "2026-11-28T12:30:00.000Z" });
    const messages: SendMessage[] = [];
    await enqueueDue(catalog, ids("2026-11-28T12:30:00.000Z"), { async send(message) { messages.push(message); } }, "https://demo.example.com");
    expect(messages).toHaveLength(1);
    expect((await catalog.getCampaign(draft.id))?.contentFrozen).toBe(true);
  });

  it("refuses a duplicate campaign name and an empty audience", async () => {
    const catalog = createMemoryCatalog();
    const first = await saveCampaign(catalog, campaignInput(), ids(), "admin");
    if (typeof first === "string") throw new Error(first);
    expect(await saveCampaign(catalog, campaignInput(), { ...ids(), newId: () => "second" }, "admin")).toBe("duplicate");
    expect(await scheduleCampaign(catalog, first.id, "2026-11-28T18:00:00.000Z", ids("2026-11-28T12:10:00.000Z"), "admin", "https://demo.example.com")).toBe("invalid");
  });

  it("pauses the campaign when SMTP authentication fails and does not send again", async () => {
    const { catalog, contact } = await granted();
    const draft = await saveCampaign(catalog, campaignInput(), ids(), "admin");
    if (typeof draft === "string") throw new Error(draft);
    await scheduleCampaign(catalog, draft.id, "2026-11-28T18:00:00.000Z", ids("2026-11-28T12:10:00.000Z"), "admin", "https://demo.example.com");
    await enqueueDue(catalog, ids("2026-11-28T18:00:01.000Z"), { async send() {} }, "https://demo.example.com");
    let sends = 0;
    const result = await processDelivery(
      catalog,
      { campaignId: draft.id, email: contact.email, idempotencyKey: `${draft.id}#${contact.email}` },
      ids("2026-11-28T18:00:02.000Z"),
      { async send() { sends += 1; throw Object.assign(new Error("535 authentication failed"), { responseCode: 535 }); } },
      { publicBaseUrl: "https://demo.example.com", claimToken: "worker-a" },
    );
    expect(result).toBe("acked");
    expect(sends).toBe(1);
    expect((await catalog.getCampaign(draft.id))?.status).toBe("PAUSED");
    expect((await catalog.getRecipient(draft.id, contact.email))?.state).toBe("QUEUED");
    expect(isAuthenticationSmtp({ responseCode: 535 })).toBe(true);
    const second = await processDelivery(
      catalog,
      { campaignId: draft.id, email: contact.email, idempotencyKey: `${draft.id}#${contact.email}` },
      ids("2026-11-28T18:00:03.000Z"),
      { async send() { sends += 1; } },
      { publicBaseUrl: "https://demo.example.com", claimToken: "worker-b" },
    );
    expect(second).toBe("acked");
    expect(sends).toBe(1);
  });

  it("does not let an import clear suppression or unsubscribe", async () => {
    const { catalog, contact } = await granted();
    await unsubscribeContact(catalog, contact.unsubscribeToken, ids("2026-11-28T13:00:00.000Z"));
    const summary = await importContacts(
      catalog,
      "email,firstName,lastName,consent\nada@example.com,Updated,Name,granted\nnew@example.com,New,Person,granted\n",
      ids("2026-11-28T13:05:00.000Z"),
      "admin",
      { updateFields: ["firstName", "lastName", "tags"] },
    );
    expect(summary).toMatchObject({ skipped: 1, imported: 1 });
    expect((await catalog.getContact(contact.id))?.firstName).toBe("Ada");
    expect(await catalog.suppressedEmails()).toContain("ada@example.com");
    const fresh = createMemoryCatalog();
    const created = await createContact(
      fresh,
      { email: "kept@example.com", firstName: "Kept", lastName: "Person", consentStatus: "granted", consentSource: "desk" },
      ids(),
      "admin",
    );
    if (typeof created === "string") throw new Error(created);
    const updated = await importContacts(
      fresh,
      "email,firstName,lastName,consent\nkept@example.com,Changed,Person,unknown\n",
      ids("2026-11-28T13:06:00.000Z"),
      "admin",
      { updateFields: ["firstName"] },
    );
    expect(updated).toMatchObject({ duplicate: 1 });
    expect((await fresh.getContact(created.id))?.firstName).toBe("Changed");
    expect((await fresh.getContact(created.id))?.consentStatus).toBe("granted");
  });
});

describe("marketing workspace authorisation", () => {
  it("rejects a missing admin claim and a non-admin, and the public unsubscribe page does not require one", async () => {
    vi.stubEnv("ENVIRONMENT", "demo");
    vi.stubEnv("COGNITO_REGION", "eu-west-2");
    vi.stubEnv("COGNITO_USER_POOL_ID", "eu-west-2_demoPool");
    vi.stubEnv("COGNITO_CLIENT_ID", "democlient");
    const denied = await api({
      routeKey: "POST /marketing/workspace",
      body: JSON.stringify({ action: "create-contact", email: "ada@example.com" }),
      requestContext: { requestId: "req", authorizer: { lambda: { hasAdmin: "false", sub: "person" } } },
    });
    expect(denied.statusCode).toBe(403);
    const { catalog, contact } = await granted();
    const deps: WorkspaceDeps = { catalog, publicBaseUrl: "https://demo.example.com", now: () => new Date("2026-11-28T12:00:00.000Z"), newId: () => "unused" };
    const page = await publicUnsubscribe(contact.unsubscribeToken, deps);
    expect(page.statusCode).toBe(200);
    expect(page.body).not.toContain(contact.id);
    const created = await workspaceApi(
      {
        body: JSON.stringify({ action: "save-campaign", ...campaignInput() }),
        requestContext: { authorizer: { lambda: { sub: "admin" } } },
      },
      "POST /marketing/workspace",
      deps,
      "req-2",
    );
    expect(created.statusCode).toBe(200);
    expect(JSON.parse(created.body).eligibleCount).toBe(0);
  });

  it("sends one personalised campaign test and does not queue the campaign", async () => {
    const { catalog } = await granted();
    const draft = await saveCampaign(catalog, campaignInput(), ids(), "admin");
    if (typeof draft === "string") throw new Error(draft);
    const sent: string[] = [];
    const result = await workspaceApi(
      {
        body: JSON.stringify({ action: "test-campaign", id: draft.id, to: "tester@example.com", firstName: "Ada" }),
        requestContext: { authorizer: { lambda: { sub: "admin" } } },
      },
      "POST /marketing/workspace",
      {
        catalog,
        publicBaseUrl: "https://demo.example.com",
        now: () => new Date("2026-11-28T12:00:00.000Z"),
        newId: () => "unused",
        readSmtp: async () => ({ host: "mail.example.com", port: 465, username: "marketing", passwordSet: true }),
        sendCampaignTest: async (input) => {
          sent.push(`${input.subject}|${input.html}`);
          return "ok";
        },
      },
      "req-test",
    );
    expect(result.statusCode).toBe(200);
    const body = JSON.parse(result.body) as { smtpAccepted: boolean; delivered: boolean; bulkSendStarted: boolean; tracking: { opens: string } };
    expect(body.smtpAccepted).toBe(true);
    expect(body.delivered).toBe(false);
    expect(body.bulkSendStarted).toBe(false);
    expect(body.tracking.opens).toBe("unavailable");
    expect(sent[0]).toContain("Hello");
    expect(sent[0]).toContain("Ada");
    expect(sent[0]).not.toContain(draft.id);
    expect((await catalog.getCampaign(draft.id))?.status).toBe("DRAFT");
    expect(await catalog.listRecipients(draft.id)).toEqual([]);
  });
});
