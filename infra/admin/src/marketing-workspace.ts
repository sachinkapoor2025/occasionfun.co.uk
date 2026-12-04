import { jsonResult, type HttpResult } from "./http";
import { MarketingUnavailable } from "./marketing-routes";
import { createDynamoCatalog } from "./marketing-catalog-dynamo";
import type { Catalog } from "./marketing-catalog";
import {
  campaignReport,
  changeCampaign,
  createContact,
  deleteDraft,
  duplicateCampaign,
  eligibleContacts,
  exportContacts,
  importContacts,
  previewCampaign,
  saveCampaign,
  saveSegmentRecord,
  scheduleCampaign,
  sendCampaignNow,
  searchContacts,
  starterTemplates,
  unsubscribeContact,
  updateContact,
  archiveContact,
  type EngineIds,
} from "./marketing-engine";
import { campaignContentErrors, isTag, readTags, type RecipientCriteria } from "./marketing-domain";
import { createLambdaMailGateway, type MailOutcome } from "./marketing-gateway";
import { readObject, type SmtpPort } from "./marketing-input";
import { isEmailAddress, normaliseEmail } from "./marketing-policy";
import { createDynamoMarketingStore } from "./marketing-store";

const MAX_BODY = 300_000;

export type CampaignTestInput = {
  host: string;
  port: SmtpPort;
  username: string;
  fromName: string;
  fromEmail: string;
  to: string;
  actorSub: string;
  subject: string;
  html: string;
  text: string;
};

export type WorkspaceDeps = {
  catalog: Catalog;
  now?: () => Date;
  newId?: () => string;
  publicBaseUrl?: string;
  readSmtp?: () => Promise<{ host: string; port: SmtpPort; username: string; passwordSet: boolean } | null>;
  sendCampaignTest?: (input: CampaignTestInput) => Promise<MailOutcome>;
};

export function workspaceDeps(given?: WorkspaceDeps): WorkspaceDeps {
  if (given) return given;
  const directory = process.env.MARKETING_DIRECTORY_TABLE_NAME?.trim();
  const campaigns = process.env.MARKETING_CAMPAIGN_TABLE_NAME?.trim();
  const settingsTable = process.env.MARKETING_TABLE_NAME?.trim();
  const mailFunction = process.env.MARKETING_MAIL_FUNCTION_NAME?.trim();
  if (!directory || !campaigns) throw new MarketingUnavailable();
  const settings = settingsTable ? createDynamoMarketingStore(settingsTable) : null;
  const mail = mailFunction ? createLambdaMailGateway(mailFunction) : null;
  return {
    catalog: createDynamoCatalog(directory, campaigns),
    publicBaseUrl: process.env.MARKETING_PUBLIC_BASE_URL?.trim(),
    readSmtp: settings ? () => settings.getSettings() : undefined,
    sendCampaignTest: mail?.sendCampaignTest ? (input) => mail.sendCampaignTest!(input) : undefined,
  };
}

export function matchWorkspace(key: string): boolean {
  return key === "GET /marketing/workspace" || key === "POST /marketing/workspace";
}

function idsFor(deps: WorkspaceDeps): EngineIds {
  return { now: (deps.now ?? (() => new Date()))(), newId: deps.newId ?? (() => crypto.randomUUID()) };
}

function actor(event: { requestContext?: { authorizer?: { lambda?: { sub?: unknown } } } }): string {
  const sub = event.requestContext?.authorizer?.lambda?.sub;
  return typeof sub === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(sub) ? sub : "unknown";
}

export async function workspaceApi(
  event: { body?: string; isBase64Encoded?: boolean; requestContext?: { authorizer?: { lambda?: { sub?: unknown } } } },
  key: string,
  deps: WorkspaceDeps,
  requestId: string,
): Promise<HttpResult> {
  const ids = idsFor(deps);
  const who = actor(event);
  if (key === "GET /marketing/workspace") {
    const [contacts, tags, segments, campaigns, suppression, activity, templates] = await Promise.all([
      deps.catalog.listContacts(),
      deps.catalog.listTags(),
      deps.catalog.listSegments(),
      deps.catalog.listCampaigns(),
      deps.catalog.listSuppression(),
      deps.catalog.listActivity(30),
      deps.catalog.listTemplates(),
    ]);
    return jsonResult(200, {
      ok: true,
      contacts: contacts.slice(0, 25).map(({ unsubscribeToken: _token, ...contact }) => contact),
      contactCount: contacts.length,
      tags,
      segments,
      campaigns,
      suppression,
      activity,
      templates: [...starterTemplates(), ...templates],
      tracking: { opens: "unavailable", clicks: "unavailable", bounces: "unavailable", complaints: "unavailable" },
      requestId,
    });
  }
  if (event.isBase64Encoded || !event.body || event.body.length > MAX_BODY) {
    return jsonResult(400, { ok: false, error: "invalid_body", requestId });
  }
  let body: Record<string, unknown>;
  try {
    body = readObject(JSON.parse(event.body)) ?? {};
  } catch {
    return jsonResult(400, { ok: false, error: "invalid_body", requestId });
  }
  const action = body.action;
  if (action === "create-contact") {
    const contact = await createContact(deps.catalog, body, ids, who);
    return contact === "invalid"
      ? jsonResult(400, { ok: false, error: "invalid_contact", requestId })
      : jsonResult(200, { ok: true, contact, requestId });
  }
  if (action === "update-contact") {
    if (typeof body.id !== "string") return jsonResult(400, { ok: false, error: "invalid_contact", requestId });
    const contact = await updateContact(deps.catalog, body.id, body, ids, who);
    if (contact === "missing") return jsonResult(404, { ok: false, error: "not_found", requestId });
    if (contact === "locked") return jsonResult(409, { ok: false, error: "unsubscribed_locked", requestId });
    if (contact === "invalid") return jsonResult(400, { ok: false, error: "invalid_contact", requestId });
    return jsonResult(200, { ok: true, contact, requestId });
  }
  if (action === "archive-contact") {
    if (typeof body.id !== "string") return jsonResult(400, { ok: false, error: "invalid_contact", requestId });
    const result = await archiveContact(deps.catalog, body.id, ids, who);
    return result === "ok"
      ? jsonResult(200, { ok: true, requestId })
      : jsonResult(404, { ok: false, error: "not_found", requestId });
  }
  if (action === "import-contacts") {
    if (typeof body.csv !== "string") return jsonResult(400, { ok: false, error: "invalid_csv", requestId });
    const requested = Array.isArray(body.updateFields) ? body.updateFields : [];
    const updateFields = requested.filter((field): field is "firstName" | "lastName" | "tags" =>
      field === "firstName" || field === "lastName" || field === "tags",
    );
    const summary = await importContacts(deps.catalog, body.csv, ids, who, { updateFields });
    return summary === "too_large"
      ? jsonResult(413, { ok: false, error: "csv_too_large", requestId })
      : jsonResult(200, { ok: true, summary, requestId });
  }
  if (action === "export-contacts") {
    const csv = await exportContacts(deps.catalog, null);
    return jsonResult(200, { ok: true, csv, requestId });
  }
  if (action === "search-contacts") {
    const contacts = await searchContacts(deps.catalog, {
      text: typeof body.text === "string" ? body.text : undefined,
      tag: typeof body.tag === "string" ? body.tag : undefined,
      status: typeof body.status === "string" ? body.status : undefined,
      consent: typeof body.consent === "string" ? body.consent : undefined,
    });
    return jsonResult(200, { ok: true, contacts, requestId });
  }
  if (action === "save-tag") {
    const tags = readTags([body.name]);
    if (!tags || !isTag(tags[0])) return jsonResult(400, { ok: false, error: "invalid_tag", requestId });
    await deps.catalog.saveTag(tags[0], ids.now.toISOString());
    return jsonResult(200, { ok: true, tag: tags[0], requestId });
  }
  if (action === "save-segment") {
    const segment = await saveSegmentRecord(deps.catalog, body, ids);
    return segment === "invalid"
      ? jsonResult(400, { ok: false, error: "invalid_segment", requestId })
      : jsonResult(200, { ok: true, segment, requestId });
  }
  if (action === "save-campaign" || action === "preview-campaign") {
    const campaign = await saveCampaign(deps.catalog, body, ids, who);
    if (campaign === "missing") return jsonResult(404, { ok: false, error: "not_found", requestId });
    if (campaign === "locked") return jsonResult(409, { ok: false, error: "campaign_locked", requestId });
    if (campaign === "invalid") return jsonResult(400, { ok: false, error: "invalid_campaign", requestId });
    if (campaign === "duplicate") return jsonResult(409, { ok: false, error: "duplicate_name", requestId });
    const preview = previewCampaign(campaign, {
      firstName: "Alex",
      lastName: "Guest",
      email: "alex@example.com",
    });
    const eligible = await eligibleContacts(deps.catalog, campaign.criteria);
    return jsonResult(200, { ok: true, campaign, preview, eligibleCount: eligible.length, requestId });
  }
  if (action === "duplicate-campaign") {
    if (typeof body.id !== "string") return jsonResult(400, { ok: false, error: "invalid_campaign", requestId });
    const campaign = await duplicateCampaign(deps.catalog, body.id, ids, who);
    return campaign === "missing"
      ? jsonResult(404, { ok: false, error: "not_found", requestId })
      : jsonResult(200, { ok: true, campaign, requestId });
  }
  if (action === "delete-campaign") {
    if (typeof body.id !== "string") return jsonResult(400, { ok: false, error: "invalid_campaign", requestId });
    const result = await deleteDraft(deps.catalog, body.id, ids, who);
    if (result === "missing") return jsonResult(404, { ok: false, error: "not_found", requestId });
    if (result === "locked") return jsonResult(409, { ok: false, error: "campaign_locked", requestId });
    return jsonResult(200, { ok: true, requestId });
  }
  if (action === "schedule-campaign") {
    if (typeof body.id !== "string" || typeof body.scheduledAt !== "string") {
      return jsonResult(400, { ok: false, error: "invalid_schedule", requestId });
    }
    const campaign = await scheduleCampaign(deps.catalog, body.id, body.scheduledAt, ids, who, deps.publicBaseUrl ?? "");
    if (campaign === "missing") return jsonResult(404, { ok: false, error: "not_found", requestId });
    if (campaign === "locked") return jsonResult(409, { ok: false, error: "campaign_locked", requestId });
    if (campaign === "invalid") return jsonResult(400, { ok: false, error: "invalid_schedule", requestId });
    const eligible = await eligibleContacts(deps.catalog, campaign.criteria);
    return jsonResult(200, { ok: true, campaign, eligibleCount: eligible.length, requestId });
  }
  if (action === "send-now") {
    if (typeof body.id !== "string") return jsonResult(400, { ok: false, error: "invalid_campaign", requestId });
    const campaign = await sendCampaignNow(deps.catalog, body.id, ids, who, deps.publicBaseUrl ?? "");
    if (campaign === "missing") return jsonResult(404, { ok: false, error: "not_found", requestId });
    if (campaign === "locked") return jsonResult(409, { ok: false, error: "campaign_locked", requestId });
    if (campaign === "invalid") return jsonResult(400, { ok: false, error: "invalid_schedule", requestId });
    return jsonResult(200, { ok: true, campaign, queuedByScheduler: true, requestId });
  }
  if (action === "pause-campaign" || action === "resume-campaign" || action === "cancel-campaign" || action === "unschedule-campaign") {
    if (typeof body.id !== "string") return jsonResult(400, { ok: false, error: "invalid_campaign", requestId });
    const to = action === "pause-campaign" ? "PAUSED" : action === "resume-campaign" ? "QUEUED" : action === "cancel-campaign" ? "CANCELLED" : "DRAFT";
    const campaign = await changeCampaign(deps.catalog, body.id, to, ids, who);
    if (campaign === "missing") return jsonResult(404, { ok: false, error: "not_found", requestId });
    if (campaign === "locked") return jsonResult(409, { ok: false, error: "campaign_locked", requestId });
    return jsonResult(200, { ok: true, campaign, requestId });
  }
  if (action === "test-campaign") {
    if (typeof body.id !== "string" || typeof body.to !== "string" || !isEmailAddress(body.to)) {
      return jsonResult(400, { ok: false, error: "invalid_recipient", requestId });
    }
    if (!deps.readSmtp || !deps.sendCampaignTest) return jsonResult(503, { ok: false, error: "marketing_unavailable", requestId });
    const campaign = await deps.catalog.getCampaign(body.id);
    if (!campaign) return jsonResult(404, { ok: false, error: "not_found", requestId });
    if (campaignContentErrors(campaign).length > 0) return jsonResult(400, { ok: false, error: "invalid_campaign", requestId });
    const settings = await deps.readSmtp();
    if (!settings?.passwordSet) return jsonResult(400, { ok: false, error: "smtp_unconfigured", requestId });
    const firstName = typeof body.firstName === "string" ? body.firstName.slice(0, 80) : "Alex";
    const lastName = typeof body.lastName === "string" ? body.lastName.slice(0, 80) : "";
    const preview = previewCampaign(campaign, {
      firstName,
      lastName,
      email: normaliseEmail(body.to),
    });
    const outcome = await deps.sendCampaignTest({
      host: settings.host,
      port: settings.port,
      username: settings.username,
      fromName: campaign.senderName,
      fromEmail: campaign.senderEmail,
      to: normaliseEmail(body.to),
      actorSub: who,
      subject: preview.subject.startsWith("[TEST] ") ? preview.subject : `[TEST] ${preview.subject}`,
      html: preview.html,
      text: preview.text.startsWith("This is a test.") ? preview.text : `This is a test message. It does not start the campaign.\n\n${preview.text}`,
    });
    const unchanged = await deps.catalog.getCampaign(body.id);
    await deps.catalog.record({
      at: ids.now.toISOString(),
      action: "campaign_test",
      actor: who,
      target: normaliseEmail(body.to),
      campaignId: body.id,
    });
    if (outcome === "rate_limited") return jsonResult(429, { ok: false, error: "rate_limited", requestId });
    if (outcome !== "ok") return jsonResult(502, { ok: false, error: "smtp_failed", requestId });
    return jsonResult(200, {
      ok: true,
      smtpAccepted: true,
      delivered: false,
      status: unchanged?.status ?? campaign.status,
      bulkSendStarted: false,
      tracking: { opens: "unavailable", clicks: "unavailable", bounces: "unavailable", complaints: "unavailable" },
      requestId,
    });
  }
  if (action === "campaign-report") {
    if (typeof body.id !== "string") return jsonResult(400, { ok: false, error: "invalid_campaign", requestId });
    const report = await campaignReport(deps.catalog, body.id);
    if (report === "missing") return jsonResult(404, { ok: false, error: "not_found", requestId });
    return jsonResult(200, {
      ok: true,
      report: {
        id: String(report.id),
        status: String(report.status),
        acceptedBySmtp: "The SMTP server accepted the message. This is not delivery confirmation.",
        opens: "unavailable",
        clicks: "unavailable",
        bounces: "unavailable",
        complaints: "unavailable",
      },
      requestId,
    });
  }
  if (action === "eligible-count") {
    const criteria = body.criteria as RecipientCriteria | undefined;
    if (!criteria || (criteria.mode !== "all" && criteria.mode !== "tags" && criteria.mode !== "segment")) {
      return jsonResult(400, { ok: false, error: "invalid_criteria", requestId });
    }
    const contacts = await eligibleContacts(deps.catalog, {
      mode: criteria.mode,
      tags: criteria.tags ?? [],
      segmentId: criteria.segmentId ?? null,
      excludeTags: criteria.excludeTags ?? [],
      excludeEmails: criteria.excludeEmails ?? [],
    });
    return jsonResult(200, { ok: true, eligibleCount: contacts.length, requestId });
  }
  return jsonResult(400, { ok: false, error: "invalid_action", requestId });
}

export async function publicUnsubscribe(
  token: string,
  deps: WorkspaceDeps,
): Promise<{ statusCode: number; headers: Record<string, string>; body: string }> {
  const result = await unsubscribeContact(deps.catalog, token, idsFor(deps));
  const headers = { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" };
  if (result === "missing") {
    return { statusCode: 404, headers, body: "This unsubscribe link is not valid." };
  }
  return { statusCode: 200, headers, body: "You are unsubscribed from OccasionFun marketing email." };
}
