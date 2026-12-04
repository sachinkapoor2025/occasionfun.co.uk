import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";
import { normaliseEmail } from "./marketing-policy";
import type { Activity, Catalog, MailTemplate, Segment, Suppression } from "./marketing-catalog";
import {
  emptyStats,
  type CampaignRecipient,
  type CampaignStats,
  type CampaignStatus,
  type MarketingCampaign,
  type MarketingContact,
  type RecipientState,
} from "./marketing-domain";

const PAGE = 200;
const ACTIVITY_TTL_SECONDS = 365 * 24 * 60 * 60;

type Item = Record<string, unknown>;

function client() {
  return DynamoDBDocumentClient.from(new DynamoDBClient({}));
}

async function queryPartition(table: string, pk: string, dynamo: DynamoDBDocumentClient): Promise<Item[]> {
  const items: Item[] = [];
  let startKey: Record<string, unknown> | undefined;
  do {
    const page = await dynamo.send(
      new QueryCommand({
        TableName: table,
        KeyConditionExpression: "pk = :pk",
        ExpressionAttributeValues: { ":pk": pk },
        ExclusiveStartKey: startKey,
        Limit: PAGE,
      }),
    );
    items.push(...((page.Items ?? []) as Item[]));
    startKey = page.LastEvaluatedKey as Record<string, unknown> | undefined;
  } while (startKey && items.length < 2000);
  return items;
}

function contactItem(contact: MarketingContact): Item {
  return {
    pk: "CONTACT",
    sk: contact.id,
    gsi1pk: `EMAIL#${normaliseEmail(contact.email)}`,
    gsi1sk: contact.id,
    gsi2pk: `TOKEN#${contact.unsubscribeToken}`,
    updatedAt: contact.updatedAt,
    document: JSON.stringify(contact),
  };
}

function readContact(item: Item | undefined): MarketingContact | null {
  if (!item || typeof item.document !== "string") return null;
  return JSON.parse(item.document) as MarketingContact;
}

function campaignItem(campaign: MarketingCampaign): Item {
  return {
    pk: "CAMPAIGN",
    sk: campaign.id,
    gsi1pk: `STATUS#${campaign.status}`,
    gsi1sk: campaign.scheduledAt ?? campaign.updatedAt,
    status: campaign.status,
    scheduledAt: campaign.scheduledAt,
    updatedAt: campaign.updatedAt,
    contentFrozen: campaign.contentFrozen,
    sendWindowStart: campaign.sendWindowStart,
    sendWindowCount: campaign.sendWindowCount,
    eligible: campaign.stats.eligible,
    queued: campaign.stats.queued,
    processing: campaign.stats.processing,
    acceptedBySmtp: campaign.stats.acceptedBySmtp,
    failed: campaign.stats.failed,
    skipped: campaign.stats.skipped,
    cancelled: campaign.stats.cancelled,
    unsubscribed: campaign.stats.unsubscribed,
    document: JSON.stringify(campaign),
  };
}

function readCampaign(item: Item | undefined): MarketingCampaign | null {
  if (!item || typeof item.document !== "string") return null;
  const campaign = JSON.parse(item.document) as MarketingCampaign;
  campaign.status = (item.status as CampaignStatus) ?? campaign.status;
  campaign.scheduledAt = typeof item.scheduledAt === "string" ? item.scheduledAt : campaign.scheduledAt;
  campaign.updatedAt = typeof item.updatedAt === "string" ? item.updatedAt : campaign.updatedAt;
  campaign.contentFrozen = item.contentFrozen === true;
  campaign.sendWindowStart = typeof item.sendWindowStart === "string" ? item.sendWindowStart : null;
  campaign.sendWindowCount = typeof item.sendWindowCount === "number" ? item.sendWindowCount : 0;
  campaign.stats = {
    eligible: numberAttr(item, "eligible"),
    queued: numberAttr(item, "queued"),
    processing: numberAttr(item, "processing"),
    acceptedBySmtp: numberAttr(item, "acceptedBySmtp"),
    failed: numberAttr(item, "failed"),
    skipped: numberAttr(item, "skipped"),
    cancelled: numberAttr(item, "cancelled"),
    unsubscribed: numberAttr(item, "unsubscribed"),
  };
  return campaign;
}

function numberAttr(item: Item, key: string): number {
  return typeof item[key] === "number" ? item[key] : 0;
}

function conflict(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && (error as { name?: string }).name === "TransactionCanceledException")
    || Boolean(error && typeof error === "object" && (error as { name?: string }).name === "ConditionalCheckFailedException");
}

export function createDynamoCatalog(directoryTable: string, campaignTable: string, dynamo = client()): Catalog {
  return {
    async saveContact(contact, previousUpdatedAt) {
      const email = normaliseEmail(contact.email);
      const existing = await this.getContact(contact.id);
      const items: { Put?: object; Delete?: object }[] = [
        {
          Put: {
            TableName: directoryTable,
            Item: contactItem({ ...contact, email }),
            ConditionExpression: previousUpdatedAt === null ? "attribute_not_exists(pk)" : "updatedAt = :previous",
            ...(previousUpdatedAt === null ? {} : { ExpressionAttributeValues: { ":previous": previousUpdatedAt } }),
          },
        },
        {
          Put: {
            TableName: directoryTable,
            Item: { pk: "EMAIL", sk: email, contactId: contact.id },
            ConditionExpression: "attribute_not_exists(pk) OR contactId = :id",
            ExpressionAttributeValues: { ":id": contact.id },
          },
        },
      ];
      if (existing && normaliseEmail(existing.email) !== email) {
        items.push({
          Delete: {
            TableName: directoryTable,
            Key: { pk: "EMAIL", sk: normaliseEmail(existing.email) },
            ConditionExpression: "contactId = :id",
            ExpressionAttributeValues: { ":id": contact.id },
          },
        });
      }
      try {
        await dynamo.send(new TransactWriteCommand({ TransactItems: items as never }));
      } catch (error) {
        if (conflict(error)) return previousUpdatedAt === null ? "duplicate" : "conflict";
        throw error;
      }
      return "ok";
    },
    async getContact(id) {
      const found = await dynamo.send(new GetCommand({ TableName: directoryTable, Key: { pk: "CONTACT", sk: id } }));
      return readContact(found.Item as Item | undefined);
    },
    async contactByEmail(email) {
      const page = await dynamo.send(
        new QueryCommand({
          TableName: directoryTable,
          IndexName: "email-index",
          KeyConditionExpression: "gsi1pk = :email",
          ExpressionAttributeValues: { ":email": `EMAIL#${normaliseEmail(email)}` },
          Limit: 1,
        }),
      );
      return readContact(page.Items?.[0] as Item | undefined);
    },
    async contactByToken(token) {
      const page = await dynamo.send(
        new QueryCommand({
          TableName: directoryTable,
          IndexName: "token-index",
          KeyConditionExpression: "gsi2pk = :token",
          ExpressionAttributeValues: { ":token": `TOKEN#${token}` },
          Limit: 1,
        }),
      );
      return readContact(page.Items?.[0] as Item | undefined);
    },
    async listContacts() {
      const items = await queryPartition(directoryTable, "CONTACT", dynamo);
      return items.map((item) => readContact(item)).filter((contact): contact is MarketingContact => Boolean(contact));
    },
    async saveTag(name, at) {
      await dynamo.send(new PutCommand({ TableName: directoryTable, Item: { pk: "TAG", sk: name, updatedAt: at } }));
    },
    async listTags() {
      const items = await queryPartition(directoryTable, "TAG", dynamo);
      return items.map((item) => String(item.sk)).sort();
    },
    async saveSegment(segment) {
      await dynamo.send(
        new PutCommand({ TableName: directoryTable, Item: { pk: "SEGMENT", sk: segment.id, document: JSON.stringify(segment) } }),
      );
    },
    async listSegments() {
      const items = await queryPartition(directoryTable, "SEGMENT", dynamo);
      return items.map((item) => JSON.parse(String(item.document)) as Segment);
    },
    async suppress(entry) {
      await dynamo.send(
        new PutCommand({
          TableName: directoryTable,
          Item: { pk: "SUPPRESS", sk: normaliseEmail(entry.email), reason: entry.reason, at: entry.at },
        }),
      );
    },
    async suppressedEmails() {
      return (await this.listSuppression()).map((entry) => entry.email);
    },
    async listSuppression() {
      const items = await queryPartition(directoryTable, "SUPPRESS", dynamo);
      return items.map((item) => ({ email: String(item.sk), reason: String(item.reason), at: String(item.at) }));
    },
    async saveCampaign(campaign, previousUpdatedAt) {
      try {
        await dynamo.send(
          new PutCommand({
            TableName: campaignTable,
            Item: campaignItem(campaign),
            ConditionExpression: previousUpdatedAt === null ? "attribute_not_exists(pk)" : "updatedAt = :previous",
            ...(previousUpdatedAt === null ? {} : { ExpressionAttributeValues: { ":previous": previousUpdatedAt } }),
          }),
        );
      } catch (error) {
        if (conflict(error)) return "conflict";
        throw error;
      }
      return "ok";
    },
    async getCampaign(id) {
      const found = await dynamo.send(new GetCommand({ TableName: campaignTable, Key: { pk: "CAMPAIGN", sk: id } }));
      return readCampaign(found.Item as Item | undefined);
    },
    async listCampaigns() {
      const items = await queryPartition(campaignTable, "CAMPAIGN", dynamo);
      return items.map((item) => readCampaign(item)).filter((campaign): campaign is MarketingCampaign => Boolean(campaign));
    },
    async listCampaignsByStatus(status) {
      const items: Item[] = [];
      let startKey: Record<string, unknown> | undefined;
      do {
        const page = await dynamo.send(
          new QueryCommand({
            TableName: campaignTable,
            IndexName: "status-index",
            KeyConditionExpression: "gsi1pk = :status",
            ExpressionAttributeValues: { ":status": `STATUS#${status}` },
            ExclusiveStartKey: startKey,
          }),
        );
        items.push(...((page.Items ?? []) as Item[]));
        startKey = page.LastEvaluatedKey as Record<string, unknown> | undefined;
      } while (startKey && items.length < 2000);
      return items.map((item) => readCampaign(item)).filter((campaign): campaign is MarketingCampaign => Boolean(campaign));
    },
    async transition(id, from, to, at, patch) {
      const names: Record<string, string> = { "#status": "status" };
      const values: Record<string, unknown> = { ":to": to, ":at": at, ":gsi": `STATUS#${to}` };
      from.forEach((status, index) => {
        values[`:from${index}`] = status;
      });
      let update = "SET #status = :to, updatedAt = :at, gsi1pk = :gsi";
      if (patch && "scheduledAt" in patch) {
        update += ", scheduledAt = :when";
        values[":when"] = patch.scheduledAt;
      }
      if (patch && "contentFrozen" in patch) {
        update += ", contentFrozen = :frozen";
        values[":frozen"] = patch.contentFrozen === true;
      }
      try {
        const result = await dynamo.send(
          new UpdateCommand({
            TableName: campaignTable,
            Key: { pk: "CAMPAIGN", sk: id },
            UpdateExpression: update,
            ConditionExpression: from.map((_status, index) => `#status = :from${index}`).join(" OR "),
            ExpressionAttributeNames: names,
            ExpressionAttributeValues: values,
            ReturnValues: "ALL_NEW",
          }),
        );
        return readCampaign(result.Attributes as Item);
      } catch (error) {
        if (conflict(error)) return null;
        throw error;
      }
    },
    async addStats(id, delta) {
      const names: Record<string, string> = {};
      const values: Record<string, number> = {};
      const parts: string[] = [];
      for (const [key, value] of Object.entries(delta) as [keyof CampaignStats, number][]) {
        if (!value) continue;
        names[`#${key}`] = key;
        values[`:${key}`] = value;
        parts.push(`#${key} :${key}`);
      }
      if (parts.length === 0) return;
      await dynamo.send(
        new UpdateCommand({
          TableName: campaignTable,
          Key: { pk: "CAMPAIGN", sk: id },
          UpdateExpression: `ADD ${parts.join(", ")}`,
          ExpressionAttributeNames: names,
          ExpressionAttributeValues: values,
        }),
      );
    },
    async reserveSendSlot(id, at, limitPerMinute) {
      const cutoff = new Date(Date.parse(at) - 60_000).toISOString();
      try {
        await dynamo.send(
          new UpdateCommand({
            TableName: campaignTable,
            Key: { pk: "CAMPAIGN", sk: id },
            UpdateExpression: "SET sendWindowStart = :at, sendWindowCount = :one",
            ConditionExpression: "attribute_exists(pk) AND (attribute_not_exists(sendWindowStart) OR sendWindowStart < :cutoff)",
            ExpressionAttributeValues: { ":at": at, ":one": 1, ":cutoff": cutoff },
          }),
        );
        return "reserved";
      } catch (error) {
        if (!conflict(error)) throw error;
      }
      try {
        await dynamo.send(
          new UpdateCommand({
            TableName: campaignTable,
            Key: { pk: "CAMPAIGN", sk: id },
            UpdateExpression: "ADD sendWindowCount :one",
            ConditionExpression: "attribute_exists(pk) AND sendWindowCount < :limit AND sendWindowStart >= :cutoff",
            ExpressionAttributeValues: { ":one": 1, ":limit": limitPerMinute, ":cutoff": cutoff },
          }),
        );
        return "reserved";
      } catch (error) {
        if (conflict(error)) return "limited";
        throw error;
      }
    },
    async saveRecipient(recipient) {
      try {
        await dynamo.send(
          new PutCommand({
            TableName: campaignTable,
            Item: {
              pk: `CAMP#${recipient.campaignId}`,
              sk: `RCPT#${normaliseEmail(recipient.email)}`,
              ...recipient,
              email: normaliseEmail(recipient.email),
            },
            ConditionExpression: "attribute_not_exists(pk)",
          }),
        );
        return "created";
      } catch (error) {
        if (conflict(error)) return "exists";
        throw error;
      }
    },
    async getRecipient(campaignId, email) {
      const found = await dynamo.send(
        new GetCommand({
          TableName: campaignTable,
          Key: { pk: `CAMP#${campaignId}`, sk: `RCPT#${normaliseEmail(email)}` },
        }),
      );
      return found.Item ? (found.Item as unknown as CampaignRecipient) : null;
    },
    async claimRecipient(campaignId, email, claimToken, at) {
      try {
        const result = await dynamo.send(
          new UpdateCommand({
            TableName: campaignTable,
            Key: { pk: `CAMP#${campaignId}`, sk: `RCPT#${normaliseEmail(email)}` },
            UpdateExpression: "SET #state = :processing, claimToken = :token, attempts = attempts + :one, updatedAt = :at",
            ConditionExpression: "(#state = :pending OR #state = :queued) AND attribute_not_exists(claimToken)",
            ExpressionAttributeNames: { "#state": "state" },
            ExpressionAttributeValues: {
              ":processing": "PROCESSING",
              ":pending": "PENDING",
              ":queued": "QUEUED",
              ":token": claimToken,
              ":one": 1,
              ":at": at,
            },
            ReturnValues: "ALL_NEW",
          }),
        );
        return result.Attributes as unknown as CampaignRecipient;
      } catch (error) {
        if (conflict(error)) return null;
        throw error;
      }
    },
    async markQueued(campaignId, email, at) {
      try {
        await dynamo.send(
          new UpdateCommand({
            TableName: campaignTable,
            Key: { pk: `CAMP#${campaignId}`, sk: `RCPT#${normaliseEmail(email)}` },
            UpdateExpression: at === null ? "REMOVE lastQueuedAt" : "SET lastQueuedAt = :at",
            ...(at === null ? {} : { ExpressionAttributeValues: { ":at": at } }),
            ConditionExpression: "attribute_exists(pk)",
          }),
        );
      } catch (error) {
        if (!conflict(error)) throw error;
      }
    },
    async releaseRecipient(campaignId, email, claimToken, at) {
      try {
        await dynamo.send(
          new UpdateCommand({
            TableName: campaignTable,
            Key: { pk: `CAMP#${campaignId}`, sk: `RCPT#${normaliseEmail(email)}` },
            UpdateExpression: "SET #state = :queued, updatedAt = :at REMOVE claimToken",
            ConditionExpression: "claimToken = :token AND #state = :processing",
            ExpressionAttributeNames: { "#state": "state" },
            ExpressionAttributeValues: { ":queued": "QUEUED", ":processing": "PROCESSING", ":token": claimToken, ":at": at },
          }),
        );
      } catch (error) {
        if (!conflict(error)) throw error;
      }
    },
    async finishRecipient(campaignId, email, claimToken, state, at, errorName) {
      try {
        await dynamo.send(
          new UpdateCommand({
            TableName: campaignTable,
            Key: { pk: `CAMP#${campaignId}`, sk: `RCPT#${normaliseEmail(email)}` },
            UpdateExpression: "SET #state = :state, updatedAt = :at, lastError = :error",
            ConditionExpression: "claimToken = :token AND #state = :processing",
            ExpressionAttributeNames: { "#state": "state" },
            ExpressionAttributeValues: {
              ":state": state,
              ":processing": "PROCESSING",
              ":token": claimToken,
              ":at": at,
              ":error": errorName,
            },
          }),
        );
        return true;
      } catch (error) {
        if (conflict(error)) return false;
        throw error;
      }
    },
    async listRecipients(campaignId, states) {
      const items = await queryPartition(campaignTable, `CAMP#${campaignId}`, dynamo);
      return items
        .filter((item) => String(item.sk).startsWith("RCPT#"))
        .map((item) => item as unknown as CampaignRecipient)
        .filter((recipient) => !states || states.includes(recipient.state));
    },
    async recoverStale(campaignId, olderThan, at) {
      const stale = (await this.listRecipients(campaignId, ["PROCESSING"])).filter((recipient) => recipient.updatedAt < olderThan);
      const recovered: CampaignRecipient[] = [];
      for (const recipient of stale) {
        if (!recipient.claimToken) continue;
        await this.releaseRecipient(campaignId, recipient.email, recipient.claimToken, at);
        const next = await this.getRecipient(campaignId, recipient.email);
        if (next) recovered.push(next);
      }
      return recovered;
    },
    async saveTemplate(template) {
      await dynamo.send(
        new PutCommand({
          TableName: campaignTable,
          Item: { pk: "TEMPLATE", sk: template.id, document: JSON.stringify(template) },
        }),
      );
    },
    async listTemplates() {
      const items = await queryPartition(campaignTable, "TEMPLATE", dynamo);
      return items.map((item) => JSON.parse(String(item.document)) as MailTemplate);
    },
    async record(entry) {
      await dynamo.send(
        new PutCommand({
          TableName: directoryTable,
          Item: {
            pk: "AUDIT",
            sk: `${entry.at}#${crypto.randomUUID()}`,
            ...entry,
            expiresAt: Math.floor(Date.parse(entry.at) / 1000) + ACTIVITY_TTL_SECONDS,
          },
        }),
      );
    },
    async listActivity(limit) {
      const page = await dynamo.send(
        new QueryCommand({
          TableName: directoryTable,
          KeyConditionExpression: "pk = :pk",
          ExpressionAttributeValues: { ":pk": "AUDIT" },
          Limit: limit,
          ScanIndexForward: false,
        }),
      );
      return (page.Items ?? []) as Activity[];
    },
  };
}
