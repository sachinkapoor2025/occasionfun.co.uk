import { isEmailAddress, normaliseEmail } from "./marketing-policy";
import type { Catalog, Segment } from "./marketing-catalog";
import {
  campaignContentErrors,
  contactIsEligible,
  csvCell,
  emptyStats,
  idempotencyKey,
  isAuthenticationSmtp,
  isPermanentSmtp,
  isTransientSmtp,
  matchesCriteria,
  newToken,
  parseCsv,
  personalise,
  readCustom,
  readTags,
  sanitizeHtml,
  STARTER_TEMPLATES,
  type CampaignStatus,
  type ImportSummary,
  type MarketingCampaign,
  type MarketingContact,
  type RecipientCriteria,
} from "./marketing-domain";

export type EngineIds = {
  now: Date;
  newId: () => string;
  token?: () => string;
};

const DEFAULT_LIMIT_PER_MINUTE = 30;
const MAX_ATTEMPTS = 5;

export type SendMessage = {
  campaignId: string;
  email: string;
  idempotencyKey: string;
};

export type SendQueue = {
  send(message: SendMessage): Promise<void>;
};

export type CampaignSender = {
  send(message: {
    from: string;
    to: string;
    replyTo: string;
    subject: string;
    html: string;
    text: string;
  }): Promise<void>;
};

function tokenOf(ids: EngineIds): string {
  return ids.token ? ids.token() : newToken();
}

function criteriaOf(value: unknown): RecipientCriteria | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const mode = record.mode;
  if (mode !== "all" && mode !== "tags" && mode !== "segment") return null;
  const tags = readTags(record.tags ?? []);
  const excludeTags = readTags(record.excludeTags ?? []);
  if (!tags || !excludeTags) return null;
  const segmentId = record.segmentId == null ? null : typeof record.segmentId === "string" ? record.segmentId : null;
  if (record.segmentId != null && !segmentId) return null;
  if (!Array.isArray(record.excludeEmails) || record.excludeEmails.length > 100) return null;
  const excludeEmails: string[] = [];
  for (const email of record.excludeEmails) {
    if (typeof email !== "string" || !isEmailAddress(email)) return null;
    excludeEmails.push(normaliseEmail(email));
  }
  if (mode === "tags" && tags.length === 0) return null;
  if (mode === "segment" && !segmentId) return null;
  return { mode, tags, segmentId, excludeTags, excludeEmails };
}

export async function eligibleContacts(catalog: Catalog, criteria: RecipientCriteria): Promise<MarketingContact[]> {
  const [contacts, suppressed, segments] = await Promise.all([
    catalog.listContacts(),
    catalog.suppressedEmails(),
    catalog.listSegments(),
  ]);
  const blocked = new Set(suppressed.map(normaliseEmail));
  const segment = segments.find((item) => item.id === criteria.segmentId);
  const tags = criteria.mode === "segment" ? (segment?.tags ?? []) : criteria.tags;
  const seen = new Set<string>();
  const selected: MarketingContact[] = [];
  for (const contact of contacts) {
    const email = normaliseEmail(contact.email);
    if (seen.has(email) || !matchesCriteria(contact, criteria, tags, blocked)) continue;
    seen.add(email);
    selected.push(contact);
  }
  return selected;
}

export async function createContact(
  catalog: Catalog,
  input: Record<string, unknown>,
  ids: EngineIds,
  actor: string,
): Promise<MarketingContact | "invalid"> {
  if (typeof input.email !== "string" || !isEmailAddress(input.email)) return "invalid";
  const firstName = typeof input.firstName === "string" ? input.firstName.trim() : "";
  const lastName = typeof input.lastName === "string" ? input.lastName.trim() : "";
  const tags = readTags(input.tags ?? []);
  const custom = readCustom(input.custom ?? {});
  if (!tags || !custom || firstName.length > 80 || lastName.length > 80) return "invalid";
  const consent = input.consentStatus === "granted";
  if (input.consentStatus === "granted" && (typeof input.consentSource !== "string" || input.consentSource.trim().length < 2)) {
    return "invalid";
  }
  const stamp = ids.now.toISOString();
  const contact: MarketingContact = {
    id: ids.newId(),
    email: normaliseEmail(input.email),
    firstName,
    lastName,
    tags,
    custom,
    subscriptionStatus: consent ? "subscribed" : "pending",
    consentStatus: consent ? "granted" : "unknown",
    consentSource: consent ? (input.consentSource as string).trim() : null,
    consentAt: consent ? stamp : null,
    unsubscribedAt: null,
    unsubscribeToken: tokenOf(ids),
    createdAt: stamp,
    updatedAt: stamp,
  };
  const saved = await catalog.saveContact(contact, null);
  if (saved === "duplicate") return "invalid";
  await catalog.record({ at: stamp, action: "contact_created", actor, target: contact.id });
  for (const tag of tags) await catalog.saveTag(tag, stamp);
  return contact;
}

export async function updateContact(
  catalog: Catalog,
  id: string,
  input: Record<string, unknown>,
  ids: EngineIds,
  actor: string,
): Promise<MarketingContact | "invalid" | "missing" | "locked"> {
  const current = await catalog.getContact(id);
  if (!current) return "missing";
  if (current.subscriptionStatus === "unsubscribed" || current.unsubscribedAt) return "locked";
  const firstName = typeof input.firstName === "string" ? input.firstName.trim() : current.firstName;
  const lastName = typeof input.lastName === "string" ? input.lastName.trim() : current.lastName;
  const tags = input.tags === undefined ? current.tags : readTags(input.tags);
  const custom = input.custom === undefined ? current.custom : readCustom(input.custom);
  if (!tags || !custom || firstName.length > 80 || lastName.length > 80) return "invalid";
  const next: MarketingContact = { ...current, firstName, lastName, tags, custom, updatedAt: ids.now.toISOString() };
  if (input.email !== undefined) {
    if (typeof input.email !== "string" || !isEmailAddress(input.email)) return "invalid";
    next.email = normaliseEmail(input.email);
  }
  const saved = await catalog.saveContact(next, current.updatedAt);
  if (saved !== "ok") return "invalid";
  await catalog.record({ at: next.updatedAt, action: "contact_updated", actor, target: id });
  return next;
}

export async function archiveContact(catalog: Catalog, id: string, ids: EngineIds, actor: string): Promise<"ok" | "missing"> {
  const current = await catalog.getContact(id);
  if (!current) return "missing";
  const stamp = ids.now.toISOString();
  const saved = await catalog.saveContact(
    { ...current, subscriptionStatus: "archived", updatedAt: stamp },
    current.updatedAt,
  );
  if (saved !== "ok") return "missing";
  if (current.subscriptionStatus === "unsubscribed" || current.unsubscribedAt) {
    await catalog.suppress({ email: current.email, reason: "unsubscribe", at: stamp });
  }
  await catalog.record({ at: stamp, action: "contact_archived", actor, target: id });
  return "ok";
}

export async function importContacts(
  catalog: Catalog,
  csv: string,
  ids: EngineIds,
  actor: string,
  options?: { updateFields?: Array<"firstName" | "lastName" | "tags"> },
): Promise<ImportSummary | "too_large"> {
  const parsed = parseCsv(csv);
  if (parsed === "too_large") return parsed;
  const summary: ImportSummary = { imported: 0, skipped: 0, invalid: parsed.invalid, duplicate: 0 };
  const suppressed = new Set((await catalog.suppressedEmails()).map(normaliseEmail));
  const updates = new Set(options?.updateFields ?? []);
  for (const row of parsed.rows) {
    if (suppressed.has(row.email)) {
      summary.skipped += 1;
      continue;
    }
    const existing = await catalog.contactByEmail(row.email);
    if (existing) {
      summary.duplicate += 1;
      if (updates.size === 0 || existing.subscriptionStatus === "unsubscribed" || existing.unsubscribedAt) {
        if (updates.size > 0) summary.skipped += 1;
        continue;
      }
      const patch: Record<string, unknown> = {};
      if (updates.has("firstName")) patch.firstName = row.firstName;
      if (updates.has("lastName")) patch.lastName = row.lastName;
      if (updates.has("tags")) patch.tags = row.tags;
      const updated = await updateContact(catalog, existing.id, patch, ids, actor);
      if (updated === "invalid" || updated === "locked" || updated === "missing") summary.skipped += 1;
      continue;
    }
    const created = await createContact(
      catalog,
      {
        email: row.email,
        firstName: row.firstName,
        lastName: row.lastName,
        tags: row.tags,
        consentStatus: row.consent,
        consentSource: row.consent === "granted" ? "csv-import" : undefined,
      },
      ids,
      actor,
    );
    if (created === "invalid") summary.skipped += 1;
    else summary.imported += 1;
  }
  await catalog.record({ at: ids.now.toISOString(), action: "contacts_imported", actor, target: String(summary.imported) });
  return summary;
}

export async function exportContacts(catalog: Catalog, criteria: RecipientCriteria | null): Promise<string> {
  const contacts = criteria ? await eligibleContacts(catalog, criteria) : await catalog.listContacts();
  const lines = ["email,firstName,lastName,tags,subscriptionStatus,consentStatus"];
  for (const contact of contacts) {
    lines.push(
      [
        csvCell(contact.email),
        csvCell(contact.firstName),
        csvCell(contact.lastName),
        csvCell(contact.tags.join("|")),
        csvCell(contact.subscriptionStatus),
        csvCell(contact.consentStatus),
      ].join(","),
    );
  }
  return `${lines.join("\n")}\n`;
}

export async function searchContacts(
  catalog: Catalog,
  query: { text?: string; tag?: string; status?: string; consent?: string },
): Promise<MarketingContact[]> {
  const text = query.text?.trim().toLowerCase() ?? "";
  return (await catalog.listContacts()).filter((contact) => {
    if (text && !`${contact.email} ${contact.firstName} ${contact.lastName}`.toLowerCase().includes(text)) return false;
    if (query.tag && !contact.tags.includes(query.tag)) return false;
    if (query.status && contact.subscriptionStatus !== query.status) return false;
    if (query.consent && contact.consentStatus !== query.consent) return false;
    return true;
  });
}

function campaignFrom(input: Record<string, unknown>, ids: EngineIds, actor: string, current?: MarketingCampaign): MarketingCampaign | "invalid" {
  const criteria = criteriaOf(input.criteria ?? current?.criteria ?? { mode: "all", tags: [], segmentId: null, excludeTags: [], excludeEmails: [] });
  if (!criteria) return "invalid";
  const html = sanitizeHtml(typeof input.html === "string" ? input.html : current?.html ?? "");
  const campaign: MarketingCampaign = {
    id: current?.id ?? ids.newId(),
    name: typeof input.name === "string" ? input.name.trim() : current?.name ?? "",
    description: typeof input.description === "string" ? input.description.slice(0, 500) : current?.description ?? "",
    subject: typeof input.subject === "string" ? input.subject.trim() : current?.subject ?? "",
    senderName: typeof input.senderName === "string" ? input.senderName.trim() : current?.senderName ?? "",
    senderEmail: typeof input.senderEmail === "string" ? normaliseEmail(input.senderEmail) : current?.senderEmail ?? "",
    replyTo: typeof input.replyTo === "string" ? normaliseEmail(input.replyTo) : current?.replyTo ?? "",
    html,
    text: typeof input.text === "string" ? input.text : current?.text ?? "",
    criteria,
    status: current?.status ?? "DRAFT",
    scheduledAt: current?.scheduledAt ?? null,
    createdBy: current?.createdBy ?? actor,
    createdAt: current?.createdAt ?? ids.now.toISOString(),
    updatedAt: ids.now.toISOString(),
    contentFrozen: current?.contentFrozen ?? false,
    stats: current?.stats ?? emptyStats(),
    sendWindowStart: current?.sendWindowStart ?? null,
    sendWindowCount: current?.sendWindowCount ?? 0,
  };
  return campaign;
}

async function campaignNameTaken(catalog: Catalog, name: string, exceptId: string): Promise<boolean> {
  const key = name.trim().toLowerCase();
  if (!key) return true;
  const campaigns = await catalog.listCampaigns();
  return campaigns.some((campaign) => campaign.id !== exceptId && campaign.status !== "CANCELLED" && campaign.name.trim().toLowerCase() === key);
}

export async function saveCampaign(
  catalog: Catalog,
  input: Record<string, unknown>,
  ids: EngineIds,
  actor: string,
): Promise<MarketingCampaign | "invalid" | "locked" | "missing" | "duplicate"> {
  const id = typeof input.id === "string" ? input.id : "";
  const current = id ? await catalog.getCampaign(id) : null;
  if (id && !current) return "missing";
  if (current?.contentFrozen) return "locked";
  const campaign = campaignFrom(input, ids, actor, current ?? undefined);
  if (campaign === "invalid" || campaign.name.length < 1) return "invalid";
  if (await campaignNameTaken(catalog, campaign.name, campaign.id)) return "duplicate";
  const saved = await catalog.saveCampaign(campaign, current?.updatedAt ?? null);
  if (saved !== "ok") return "invalid";
  await catalog.record({ at: campaign.updatedAt, action: current ? "campaign_updated" : "campaign_created", actor, target: campaign.id });
  return campaign;
}

export async function duplicateCampaign(catalog: Catalog, id: string, ids: EngineIds, actor: string): Promise<MarketingCampaign | "missing"> {
  const current = await catalog.getCampaign(id);
  if (!current) return "missing";
  const stamp = ids.now.toISOString();
  const name = await unusedCampaignName(catalog, `${current.name} copy`.slice(0, 120));
  const copy: MarketingCampaign = {
    ...structuredClone(current),
    id: ids.newId(),
    name,
    status: "DRAFT",
    scheduledAt: null,
    contentFrozen: false,
    stats: emptyStats(),
    createdBy: actor,
    createdAt: stamp,
    updatedAt: stamp,
    sendWindowStart: null,
    sendWindowCount: 0,
  };
  await catalog.saveCampaign(copy, null);
  return copy;
}

export async function deleteDraft(catalog: Catalog, id: string, ids: EngineIds, actor: string): Promise<"ok" | "missing" | "locked"> {
  const current = await catalog.getCampaign(id);
  if (!current) return "missing";
  if (current.status !== "DRAFT") return "locked";
  const moved = await catalog.transition(id, ["DRAFT"], "CANCELLED", ids.now.toISOString());
  if (!moved) return "locked";
  await catalog.record({ at: ids.now.toISOString(), action: "campaign_deleted", actor, target: id });
  return "ok";
}

export function previewCampaign(campaign: MarketingCampaign, sample: { firstName: string; lastName: string; email: string }): { subject: string; html: string; text: string } {
  const values = { ...sample, unsubscribeUrl: "https://example.invalid/unsubscribe-preview" };
  return {
    subject: personalise(campaign.subject, values),
    html: personalise(sanitizeHtml(campaign.html), values),
    text: personalise(campaign.text, values),
  };
}

export async function scheduleCampaign(
  catalog: Catalog,
  id: string,
  scheduledAt: string,
  ids: EngineIds,
  actor: string,
  publicBaseUrl: string,
): Promise<MarketingCampaign | "invalid" | "missing" | "locked"> {
  const current = await catalog.getCampaign(id);
  if (!current) return "missing";
  if (current.status !== "DRAFT" && current.status !== "SCHEDULED") return "locked";
  const when = Date.parse(scheduledAt);
  if (!Number.isFinite(when) || when <= ids.now.getTime()) return "invalid";
  if (!publicBaseUrl.startsWith("https://")) return "invalid";
  const errors = campaignContentErrors(current);
  if (errors.length > 0) return "invalid";
  const audience = await eligibleContacts(catalog, current.criteria);
  if (audience.length === 0) return "invalid";
  const moved = await catalog.transition(id, [current.status], "SCHEDULED", ids.now.toISOString(), { scheduledAt });
  if (!moved) return "locked";
  await catalog.record({ at: ids.now.toISOString(), action: "campaign_scheduled", actor, target: id, campaignId: id });
  const saved = await catalog.getCampaign(id);
  return saved ?? "missing";
}

export async function sendCampaignNow(
  catalog: Catalog,
  id: string,
  ids: EngineIds,
  actor: string,
  publicBaseUrl: string,
): Promise<MarketingCampaign | "invalid" | "missing" | "locked"> {
  const current = await catalog.getCampaign(id);
  if (!current) return "missing";
  if (current.status !== "DRAFT" && current.status !== "SCHEDULED") return "locked";
  if (!publicBaseUrl.startsWith("https://")) return "invalid";
  if (campaignContentErrors(current).length > 0) return "invalid";
  const audience = await eligibleContacts(catalog, current.criteria);
  if (audience.length === 0) return "invalid";
  const due = ids.now.toISOString();
  const moved = await catalog.transition(id, [current.status], "SCHEDULED", due, { scheduledAt: due });
  if (!moved) return "locked";
  await catalog.record({ at: due, action: "campaign_send_requested", actor, target: id, campaignId: id });
  return (await catalog.getCampaign(id)) ?? "missing";
}

export async function changeCampaign(
  catalog: Catalog,
  id: string,
  to: CampaignStatus,
  ids: EngineIds,
  actor: string,
  queue?: SendQueue,
): Promise<MarketingCampaign | "missing" | "locked"> {
  const current = await catalog.getCampaign(id);
  if (!current) return "missing";
  const from: CampaignStatus[] =
    to === "PAUSED"
      ? ["QUEUED", "SENDING"]
      : to === "CANCELLED"
        ? ["DRAFT", "SCHEDULED", "QUEUED", "SENDING", "PAUSED"]
        : to === "QUEUED"
          ? ["PAUSED"]
          : to === "DRAFT"
            ? ["SCHEDULED"]
            : [];
  const moved = await catalog.transition(id, from, to, ids.now.toISOString(), to === "DRAFT" ? { scheduledAt: null } : undefined);
  if (!moved) return "locked";
  if (to === "CANCELLED") {
    const pending = await catalog.listRecipients(id, ["PENDING", "QUEUED"]);
    for (const recipient of pending) {
      const claimed = await catalog.claimRecipient(id, recipient.email, "cancel", ids.now.toISOString());
      if (!claimed) continue;
      await catalog.finishRecipient(id, recipient.email, "cancel", "CANCELLED", ids.now.toISOString(), null);
      await catalog.addStats(id, { cancelled: 1 });
    }
  }
  if (to === "QUEUED") {
    const pending = await catalog.listRecipients(id, ["PENDING", "QUEUED"]);
    for (const recipient of pending) await catalog.markQueued(id, recipient.email, null);
    if (queue) await enqueuePending(catalog, id, queue, ids.now.toISOString());
  }
  await catalog.record({ at: ids.now.toISOString(), action: `campaign_${to.toLowerCase()}`, actor, target: id, campaignId: id });
  return (await catalog.getCampaign(id)) ?? "missing";
}

async function unusedCampaignName(catalog: Catalog, preferred: string): Promise<string> {
  let name = preferred.slice(0, 120);
  let suffix = 2;
  while (await campaignNameTaken(catalog, name, "")) {
    const tail = ` ${suffix}`;
    name = `${preferred.slice(0, 120 - tail.length)}${tail}`;
    suffix += 1;
  }
  return name;
}

async function enqueuePending(catalog: Catalog, campaignId: string, queue: SendQueue, at: string): Promise<number> {
  const pending = await catalog.listRecipients(campaignId, ["PENDING", "QUEUED"]);
  let count = 0;
  for (const recipient of pending) {
    await queue.send({ campaignId, email: recipient.email, idempotencyKey: recipient.idempotencyKey });
    await catalog.markQueued(campaignId, recipient.email, at);
    count += 1;
  }
  return count;
}

export async function enqueueDue(
  catalog: Catalog,
  ids: EngineIds,
  queue: SendQueue,
  publicBaseUrl: string,
): Promise<string[]> {
  const started: string[] = [];
  const campaigns = [
    ...(await catalog.listCampaignsByStatus("SCHEDULED")),
    ...(await catalog.listCampaignsByStatus("QUEUED")),
    ...(await catalog.listCampaignsByStatus("SENDING")),
  ];
  for (const campaign of campaigns) {
    if (campaign.status !== "SCHEDULED" || !campaign.scheduledAt) continue;
    if (Date.parse(campaign.scheduledAt) > ids.now.getTime()) continue;
    const selected = publicBaseUrl.startsWith("https://") ? await eligibleContacts(catalog, campaign.criteria) : [];
    if (selected.length === 0) {
      await catalog.record({
        at: ids.now.toISOString(),
        action: "campaign_blocked_empty",
        actor: "scheduler",
        target: campaign.id,
        campaignId: campaign.id,
      });
      continue;
    }
    const moved = await catalog.transition(campaign.id, ["SCHEDULED"], "QUEUED", ids.now.toISOString(), { contentFrozen: true });
    if (!moved) continue;
    await catalog.addStats(campaign.id, { eligible: selected.length });
    for (const contact of selected) {
      const created = await catalog.saveRecipient({
        campaignId: campaign.id,
        email: contact.email,
        contactId: contact.id,
        state: "QUEUED",
        idempotencyKey: idempotencyKey(campaign.id, contact.email),
        attempts: 0,
        claimToken: null,
        updatedAt: ids.now.toISOString(),
        lastQueuedAt: null,
        lastError: null,
      });
      if (created === "created") {
        await queue.send({
          campaignId: campaign.id,
          email: contact.email,
          idempotencyKey: idempotencyKey(campaign.id, contact.email),
        });
        await catalog.markQueued(campaign.id, contact.email, ids.now.toISOString());
        await catalog.addStats(campaign.id, { queued: 1 });
      }
    }
    const queued = await catalog.listRecipients(campaign.id, ["QUEUED", "PENDING", "PROCESSING"]);
    if (queued.length === 0) await catalog.transition(campaign.id, ["QUEUED"], "COMPLETED", ids.now.toISOString());
    else await catalog.transition(campaign.id, ["QUEUED"], "SENDING", ids.now.toISOString());
    started.push(campaign.id);
  }
  for (const campaign of campaigns) {
    if (campaign.status !== "QUEUED" && campaign.status !== "SENDING") continue;
    const staleBefore = new Date(ids.now.getTime() - 120_000).toISOString();
    await catalog.recoverStale(campaign.id, staleBefore, ids.now.toISOString());
    const waiting = await catalog.listRecipients(campaign.id, ["PENDING", "QUEUED"]);
    for (const recipient of waiting) {
      if (recipient.lastQueuedAt && recipient.lastQueuedAt >= recipient.updatedAt) continue;
      await queue.send({ campaignId: campaign.id, email: recipient.email, idempotencyKey: recipient.idempotencyKey });
      await catalog.markQueued(campaign.id, recipient.email, ids.now.toISOString());
    }
    if (campaign.status === "QUEUED" && waiting.length > 0) {
      await catalog.transition(campaign.id, ["QUEUED"], "SENDING", ids.now.toISOString());
    }
  }
  return started;
}

export async function processDelivery(
  catalog: Catalog,
  message: SendMessage,
  ids: EngineIds,
  sender: CampaignSender,
  options: { publicBaseUrl: string; limitPerMinute?: number; claimToken: string },
): Promise<"acked" | "retry"> {
  const campaign = await catalog.getCampaign(message.campaignId);
  if (!campaign) return "acked";
  if (campaign.status === "CANCELLED" || campaign.status === "PAUSED") return "acked";
  if (campaign.status !== "SENDING" && campaign.status !== "QUEUED") return "acked";
  const existing = await catalog.getRecipient(message.campaignId, message.email);
  if (!existing || existing.idempotencyKey !== message.idempotencyKey) return "acked";
  if (["ACCEPTED_BY_SMTP", "FAILED", "SKIPPED", "CANCELLED"].includes(existing.state)) return "acked";
  if (existing.attempts >= MAX_ATTEMPTS) {
    const claimed = await catalog.claimRecipient(message.campaignId, message.email, options.claimToken, ids.now.toISOString());
    if (claimed) {
      await catalog.finishRecipient(message.campaignId, message.email, options.claimToken, "FAILED", ids.now.toISOString(), "retry_exhausted");
      await catalog.addStats(message.campaignId, { failed: 1 });
    }
    return "acked";
  }
  const claimed = await catalog.claimRecipient(message.campaignId, message.email, options.claimToken, ids.now.toISOString());
  if (!claimed) return "acked";
  const slot = await catalog.reserveSendSlot(message.campaignId, ids.now.toISOString(), options.limitPerMinute ?? DEFAULT_LIMIT_PER_MINUTE);
  if (slot === "limited") {
    await catalog.releaseRecipient(message.campaignId, message.email, options.claimToken, ids.now.toISOString());
    return "retry";
  }
  const latest = await catalog.getCampaign(message.campaignId);
  if (!latest || latest.status === "PAUSED") {
    await catalog.releaseRecipient(message.campaignId, message.email, options.claimToken, ids.now.toISOString());
    return "acked";
  }
  if (latest.status === "CANCELLED") {
    await catalog.finishRecipient(message.campaignId, message.email, options.claimToken, "CANCELLED", ids.now.toISOString(), null);
    await catalog.addStats(message.campaignId, { cancelled: 1 });
    return "acked";
  }
  await catalog.addStats(message.campaignId, { processing: 1 });
  const contact = await catalog.getContact(claimed.contactId);
  const suppressed = new Set(await catalog.suppressedEmails());
  if (!contact || !contactIsEligible(contact, suppressed)) {
    await catalog.finishRecipient(message.campaignId, message.email, options.claimToken, "SKIPPED", ids.now.toISOString(), "ineligible");
    await catalog.addStats(message.campaignId, { skipped: 1, processing: -1 });
    await finishCampaignIfIdle(catalog, message.campaignId, ids);
    return "acked";
  }
  const unsubscribeUrl = `${options.publicBaseUrl.replace(/\/$/, "")}/u/${contact.unsubscribeToken}`;
  const values = {
    firstName: contact.firstName,
    lastName: contact.lastName,
    email: contact.email,
    unsubscribeUrl,
  };
  try {
    await sender.send({
      from: `${campaign.senderName} <${campaign.senderEmail}>`,
      to: contact.email,
      replyTo: campaign.replyTo,
      subject: personalise(campaign.subject, values),
      html: personalise(sanitizeHtml(campaign.html), values),
      text: personalise(campaign.text, values),
    });
    await catalog.finishRecipient(message.campaignId, message.email, options.claimToken, "ACCEPTED_BY_SMTP", ids.now.toISOString(), null);
    await catalog.addStats(message.campaignId, { acceptedBySmtp: 1, processing: -1 });
    await catalog.record({
      at: ids.now.toISOString(),
      action: "smtp_accepted",
      actor: "worker",
      target: contact.id,
      campaignId: campaign.id,
    });
  } catch (error) {
    if (isAuthenticationSmtp(error)) {
      await catalog.releaseRecipient(message.campaignId, message.email, options.claimToken, ids.now.toISOString());
      await catalog.addStats(message.campaignId, { processing: -1 });
      await catalog.transition(message.campaignId, ["SENDING", "QUEUED"], "PAUSED", ids.now.toISOString());
      await catalog.record({
        at: ids.now.toISOString(),
        action: "smtp_authentication_paused",
        actor: "worker",
        target: contact.id,
        campaignId: campaign.id,
      });
      return "acked";
    }
    if (isPermanentSmtp(error)) {
      await catalog.finishRecipient(message.campaignId, message.email, options.claimToken, "FAILED", ids.now.toISOString(), "permanent_smtp");
      await catalog.addStats(message.campaignId, { failed: 1, processing: -1 });
      await finishCampaignIfIdle(catalog, message.campaignId, ids);
      return "acked";
    }
    await catalog.releaseRecipient(message.campaignId, message.email, options.claimToken, ids.now.toISOString());
    await catalog.addStats(message.campaignId, { processing: -1 });
    if (!isTransientSmtp(error)) return "retry";
    return "retry";
  }
  await finishCampaignIfIdle(catalog, message.campaignId, ids);
  return "acked";
}

async function finishCampaignIfIdle(catalog: Catalog, campaignId: string, ids: EngineIds): Promise<void> {
  const open = await catalog.listRecipients(campaignId, ["PENDING", "QUEUED", "PROCESSING"]);
  if (open.length > 0) return;
  const failed = await catalog.listRecipients(campaignId, ["FAILED"]);
  const next: CampaignStatus = failed.length > 0 ? "FAILED" : "COMPLETED";
  await catalog.transition(campaignId, ["SENDING", "QUEUED"], next, ids.now.toISOString());
}

export async function unsubscribeContact(catalog: Catalog, token: string, ids: EngineIds): Promise<"ok" | "missing"> {
  if (!/^[a-f0-9]{64}$/.test(token)) return "missing";
  const contact = await catalog.contactByToken(token);
  if (!contact) return "missing";
  const stamp = ids.now.toISOString();
  if (contact.subscriptionStatus !== "unsubscribed") {
    const saved = await catalog.saveContact(
      {
        ...contact,
        subscriptionStatus: "unsubscribed",
        consentStatus: "withdrawn",
        unsubscribedAt: stamp,
        updatedAt: stamp,
      },
      contact.updatedAt,
    );
    if (saved === "ok") {
      await catalog.suppress({ email: contact.email, reason: "unsubscribe", at: stamp });
      await catalog.record({ at: stamp, action: "unsubscribed", actor: "recipient", target: contact.id });
    }
  }
  return "ok";
}

export async function campaignReport(catalog: Catalog, id: string): Promise<Record<string, unknown> | "missing"> {
  const campaign = await catalog.getCampaign(id);
  if (!campaign) return "missing";
  return {
    id: campaign.id,
    status: campaign.status,
    stats: campaign.stats,
    definitions: {
      acceptedBySmtp: "The SMTP server accepted the message. This is not delivery confirmation.",
      opens: "unavailable",
      clicks: "unavailable",
      bounces: "unavailable",
      complaints: "unavailable",
    },
  };
}

export function starterTemplates(): typeof STARTER_TEMPLATES {
  return STARTER_TEMPLATES;
}

export async function saveSegmentRecord(catalog: Catalog, input: Record<string, unknown>, ids: EngineIds): Promise<Segment | "invalid"> {
  const name = typeof input.name === "string" ? input.name.trim() : "";
  const tags = readTags(input.tags);
  if (!name || name.length > 80 || !tags || tags.length === 0) return "invalid";
  const segment = { id: typeof input.id === "string" && input.id ? input.id : ids.newId(), name, tags, updatedAt: ids.now.toISOString() };
  await catalog.saveSegment(segment);
  return segment;
}
