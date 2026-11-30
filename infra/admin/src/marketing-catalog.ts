import { normaliseEmail } from "./marketing-policy";
import {
  emptyStats,
  type CampaignRecipient,
  type CampaignStats,
  type CampaignStatus,
  type MarketingCampaign,
  type MarketingContact,
  type RecipientState,
} from "./marketing-domain";

export type Segment = {
  id: string;
  name: string;
  tags: string[];
  updatedAt: string;
};

export type MailTemplate = {
  id: string;
  name: string;
  subject: string;
  html: string;
  text: string;
  updatedAt: string;
};

export type Activity = {
  at: string;
  action: string;
  actor: string;
  target: string;
  campaignId?: string;
};

export type Suppression = {
  email: string;
  reason: string;
  at: string;
};

export type Catalog = {
  saveContact(contact: MarketingContact, previousUpdatedAt: string | null): Promise<"ok" | "conflict" | "duplicate">;
  getContact(id: string): Promise<MarketingContact | null>;
  contactByEmail(email: string): Promise<MarketingContact | null>;
  contactByToken(token: string): Promise<MarketingContact | null>;
  listContacts(): Promise<MarketingContact[]>;
  saveTag(name: string, at: string): Promise<void>;
  listTags(): Promise<string[]>;
  saveSegment(segment: Segment): Promise<void>;
  listSegments(): Promise<Segment[]>;
  suppress(entry: Suppression): Promise<void>;
  suppressedEmails(): Promise<string[]>;
  listSuppression(): Promise<Suppression[]>;
  saveCampaign(campaign: MarketingCampaign, previousUpdatedAt: string | null): Promise<"ok" | "conflict">;
  getCampaign(id: string): Promise<MarketingCampaign | null>;
  listCampaigns(): Promise<MarketingCampaign[]>;
  listCampaignsByStatus(status: CampaignStatus): Promise<MarketingCampaign[]>;
  transition(
    id: string,
    from: readonly CampaignStatus[],
    to: CampaignStatus,
    at: string,
    patch?: Partial<Pick<MarketingCampaign, "scheduledAt" | "contentFrozen">>,
  ): Promise<MarketingCampaign | null>;
  addStats(id: string, delta: Partial<CampaignStats>): Promise<void>;
  reserveSendSlot(id: string, at: string, limitPerMinute: number): Promise<"reserved" | "limited" | "missing">;
  saveRecipient(recipient: CampaignRecipient): Promise<"created" | "exists">;
  getRecipient(campaignId: string, email: string): Promise<CampaignRecipient | null>;
  claimRecipient(campaignId: string, email: string, claimToken: string, at: string): Promise<CampaignRecipient | null>;
  releaseRecipient(campaignId: string, email: string, claimToken: string, at: string): Promise<void>;
  markQueued(campaignId: string, email: string, at: string | null): Promise<void>;
  finishRecipient(
    campaignId: string,
    email: string,
    claimToken: string,
    state: RecipientState,
    at: string,
    error: string | null,
  ): Promise<boolean>;
  listRecipients(campaignId: string, states?: readonly RecipientState[]): Promise<CampaignRecipient[]>;
  recoverStale(campaignId: string, olderThan: string, at: string): Promise<CampaignRecipient[]>;
  saveTemplate(template: MailTemplate): Promise<void>;
  listTemplates(): Promise<MailTemplate[]>;
  record(entry: Activity): Promise<void>;
  listActivity(limit: number): Promise<Activity[]>;
};

export function createMemoryCatalog(): Catalog {
  const contacts = new Map<string, MarketingContact>();
  const emailIndex = new Map<string, string>();
  const tokenIndex = new Map<string, string>();
  const tags = new Map<string, string>();
  const segments = new Map<string, Segment>();
  const suppression = new Map<string, Suppression>();
  const campaigns = new Map<string, MarketingCampaign>();
  const recipients = new Map<string, CampaignRecipient>();
  const templates = new Map<string, MailTemplate>();
  const activity: Activity[] = [];

  const recipientKey = (campaignId: string, email: string) => `${campaignId}#${normaliseEmail(email)}`;

  return {
    async saveContact(contact, previousUpdatedAt) {
      const email = normaliseEmail(contact.email);
      const owner = emailIndex.get(email);
      if (owner && owner !== contact.id) return "duplicate";
      const current = contacts.get(contact.id);
      if (previousUpdatedAt !== null && current?.updatedAt !== previousUpdatedAt) return "conflict";
      if (previousUpdatedAt === null && current) return "conflict";
      if (current) {
        tokenIndex.delete(current.unsubscribeToken);
        if (normaliseEmail(current.email) !== email) emailIndex.delete(normaliseEmail(current.email));
      }
      contacts.set(contact.id, { ...contact, email });
      emailIndex.set(email, contact.id);
      tokenIndex.set(contact.unsubscribeToken, contact.id);
      return "ok";
    },
    async getContact(id) {
      const found = contacts.get(id);
      return found ? { ...found, tags: [...found.tags] } : null;
    },
    async contactByEmail(email) {
      const id = emailIndex.get(normaliseEmail(email));
      return id ? this.getContact(id) : null;
    },
    async contactByToken(token) {
      const id = tokenIndex.get(token);
      return id ? this.getContact(id) : null;
    },
    async listContacts() {
      return [...contacts.values()].map((contact) => ({ ...contact, tags: [...contact.tags] }));
    },
    async saveTag(name, at) {
      tags.set(name, at);
    },
    async listTags() {
      return [...tags.keys()].sort();
    },
    async saveSegment(segment) {
      segments.set(segment.id, { ...segment, tags: [...segment.tags] });
    },
    async listSegments() {
      return [...segments.values()].map((segment) => ({ ...segment, tags: [...segment.tags] }));
    },
    async suppress(entry) {
      suppression.set(normaliseEmail(entry.email), { ...entry, email: normaliseEmail(entry.email) });
    },
    async suppressedEmails() {
      return [...suppression.keys()];
    },
    async listSuppression() {
      return [...suppression.values()];
    },
    async saveCampaign(campaign, previousUpdatedAt) {
      const current = campaigns.get(campaign.id);
      if (previousUpdatedAt !== null && current?.updatedAt !== previousUpdatedAt) return "conflict";
      if (previousUpdatedAt === null && current) return "conflict";
      campaigns.set(campaign.id, structuredClone(campaign));
      return "ok";
    },
    async getCampaign(id) {
      const found = campaigns.get(id);
      return found ? structuredClone(found) : null;
    },
    async listCampaigns() {
      return [...campaigns.values()].map((campaign) => structuredClone(campaign));
    },
    async listCampaignsByStatus(status) {
      return [...campaigns.values()].filter((campaign) => campaign.status === status).map((campaign) => structuredClone(campaign));
    },
    async transition(id, from, to, at, patch) {
      const current = campaigns.get(id);
      if (!current || !from.includes(current.status)) return null;
      current.status = to;
      current.updatedAt = at;
      if (patch && "scheduledAt" in patch) current.scheduledAt = patch.scheduledAt ?? null;
      if (patch && "contentFrozen" in patch) current.contentFrozen = patch.contentFrozen ?? current.contentFrozen;
      return structuredClone(current);
    },
    async addStats(id, delta) {
      const current = campaigns.get(id);
      if (!current) return;
      for (const [key, value] of Object.entries(delta) as [keyof CampaignStats, number][]) {
        current.stats[key] += value;
      }
    },
    async reserveSendSlot(id, at, limitPerMinute) {
      const current = campaigns.get(id);
      if (!current) return "missing";
      const start = Date.parse(current.sendWindowStart ?? "");
      const now = Date.parse(at);
      if (!Number.isFinite(start) || now - start >= 60_000) {
        current.sendWindowStart = at;
        current.sendWindowCount = 0;
      }
      if (current.sendWindowCount >= limitPerMinute) return "limited";
      current.sendWindowCount += 1;
      return "reserved";
    },
    async saveRecipient(recipient) {
      const key = recipientKey(recipient.campaignId, recipient.email);
      if (recipients.has(key)) return "exists";
      recipients.set(key, { ...recipient, email: normaliseEmail(recipient.email) });
      return "created";
    },
    async getRecipient(campaignId, email) {
      const found = recipients.get(recipientKey(campaignId, email));
      return found ? { ...found } : null;
    },
    async claimRecipient(campaignId, email, claimToken, at) {
      const found = recipients.get(recipientKey(campaignId, email));
      if (!found || !["PENDING", "QUEUED"].includes(found.state) || found.claimToken) return null;
      found.state = "PROCESSING";
      found.claimToken = claimToken;
      found.attempts += 1;
      found.updatedAt = at;
      return { ...found };
    },
    async releaseRecipient(campaignId, email, claimToken, at) {
      const found = recipients.get(recipientKey(campaignId, email));
      if (!found || found.claimToken !== claimToken || found.state !== "PROCESSING") return;
      found.state = "QUEUED";
      found.claimToken = null;
      found.updatedAt = at;
    },
    async markQueued(campaignId, email, at) {
      const found = recipients.get(recipientKey(campaignId, email));
      if (!found) return;
      found.lastQueuedAt = at;
    },
    async finishRecipient(campaignId, email, claimToken, state, at, error) {
      const found = recipients.get(recipientKey(campaignId, email));
      if (!found || found.claimToken !== claimToken || found.state !== "PROCESSING") return false;
      found.state = state;
      found.updatedAt = at;
      found.lastError = error;
      return true;
    },
    async listRecipients(campaignId, states) {
      return [...recipients.values()]
        .filter((recipient) => recipient.campaignId === campaignId && (!states || states.includes(recipient.state)))
        .map((recipient) => ({ ...recipient }));
    },
    async recoverStale(campaignId, olderThan, at) {
      const recovered: CampaignRecipient[] = [];
      for (const recipient of recipients.values()) {
        if (recipient.campaignId !== campaignId || recipient.state !== "PROCESSING") continue;
        if (recipient.updatedAt >= olderThan) continue;
        recipient.state = "QUEUED";
        recipient.claimToken = null;
        recipient.updatedAt = at;
        recovered.push({ ...recipient });
      }
      return recovered;
    },
    async saveTemplate(template) {
      templates.set(template.id, { ...template });
    },
    async listTemplates() {
      return [...templates.values()];
    },
    async record(entry) {
      activity.unshift(entry);
    },
    async listActivity(limit) {
      return activity.slice(0, limit);
    },
  };
}

export function blankCampaignStats(): CampaignStats {
  return emptyStats();
}
