import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
} from "@aws-sdk/lib-dynamodb";
import type { SmtpPort } from "./marketing-input";

/** Audit and test-send rows expire. Settings, senders, and the allowlist do not. */
export const MARKETING_RETENTION_SECONDS = 365 * 24 * 60 * 60;
const SENDER_PAGE = 25;
const AUDIT_PAGE = 20;

export type SmtpTestStatus = "untested" | "smtp-accepted";

/**
 * Public mailbox settings. The password is not an attribute of this record.
 * passwordSet is a boolean the admin API can read without GetItem on the credential table.
 */
export type StoredSettings = {
  host: string;
  port: SmtpPort;
  username: string;
  passwordSet: boolean;
  updatedAt: string;
  updatedBy: string;
};

export type PublicSettings = {
  configured: boolean;
  host: string | null;
  port: SmtpPort | null;
  username: string | null;
  passwordSet: boolean;
  updatedAt: string | null;
};

export type Sender = {
  id: string;
  fromName: string;
  fromEmail: string;
  smtpTestStatus: SmtpTestStatus;
  smtpAcceptedAt: string | null;
  updatedAt: string;
};

export type AuditEntry = {
  at: string;
  action: string;
  outcome: "ok" | "failed";
  actorSub: string;
  target?: string;
};

export type TestSend = {
  id: string;
  to: string;
  senderId: string;
  outcome: "sent" | "failed";
  createdAt: string;
};

export type MarketingStore = {
  getSettings(): Promise<StoredSettings | null>;
  saveSettings(settings: StoredSettings): Promise<void>;
  listSenders(): Promise<Sender[]>;
  getSender(id: string): Promise<Sender | null>;
  saveSender(sender: Sender): Promise<void>;
  deleteSender(id: string): Promise<boolean>;
  getAllowlist(): Promise<string[]>;
  saveAllowlist(emails: string[], updatedAt: string, updatedBy: string): Promise<void>;
  addAudit(entry: AuditEntry): Promise<void>;
  listAudit(): Promise<AuditEntry[]>;
  addTest(entry: TestSend): Promise<void>;
};

export function publicSettings(settings: StoredSettings | null): PublicSettings {
  if (!settings) {
    return {
      configured: false,
      host: null,
      port: null,
      username: null,
      passwordSet: false,
      updatedAt: null,
    };
  }
  return {
    configured: true,
    host: settings.host,
    port: settings.port,
    username: settings.username,
    passwordSet: settings.passwordSet,
    updatedAt: settings.updatedAt,
  };
}

type DynamoResult = {
  Item?: Record<string, unknown>;
  Items?: Record<string, unknown>[];
};

export type MarketingDynamo = {
  get(input: Record<string, unknown>): Promise<DynamoResult>;
  put(input: Record<string, unknown>): Promise<unknown>;
  query(input: Record<string, unknown>): Promise<DynamoResult>;
  delete(input: Record<string, unknown>): Promise<unknown>;
};

function isPort(value: unknown): value is SmtpPort {
  return value === 465 || value === 587;
}

function settingsFrom(item: Record<string, unknown> | undefined): StoredSettings | null {
  if (!item || Object.prototype.hasOwnProperty.call(item, "password")) return null;
  if (
    item.pk !== "SETTINGS" ||
    typeof item.host !== "string" ||
    !isPort(item.port) ||
    typeof item.username !== "string" ||
    typeof item.passwordSet !== "boolean" ||
    typeof item.updatedAt !== "string" ||
    typeof item.updatedBy !== "string"
  ) {
    return null;
  }
  return {
    host: item.host,
    port: item.port,
    username: item.username,
    passwordSet: item.passwordSet,
    updatedAt: item.updatedAt,
    updatedBy: item.updatedBy,
  };
}

/**
 * Older rows used verificationStatus. "verified" meant the SMTP server accepted a test.
 * That is smtp-accepted. It is not ownership or domain authentication.
 */
export function smtpTestFrom(item: Record<string, unknown>): { smtpTestStatus: SmtpTestStatus; smtpAcceptedAt: string | null } | null {
  if (item.smtpTestStatus === "untested") return { smtpTestStatus: "untested", smtpAcceptedAt: null };
  if (item.smtpTestStatus === "smtp-accepted") {
    return {
      smtpTestStatus: "smtp-accepted",
      smtpAcceptedAt: typeof item.smtpAcceptedAt === "string" ? item.smtpAcceptedAt : null,
    };
  }
  if (item.verificationStatus === "verified") {
    return {
      smtpTestStatus: "smtp-accepted",
      smtpAcceptedAt: typeof item.verifiedAt === "string" ? item.verifiedAt : null,
    };
  }
  if (item.verificationStatus === "unverified") return { smtpTestStatus: "untested", smtpAcceptedAt: null };
  return null;
}

function senderFrom(item: Record<string, unknown> | undefined): Sender | null {
  if (!item || typeof item.sk !== "string") return null;
  const status = smtpTestFrom(item);
  if (!status || typeof item.fromName !== "string" || typeof item.fromEmail !== "string" || typeof item.updatedAt !== "string") {
    return null;
  }
  return {
    id: item.sk,
    fromName: item.fromName,
    fromEmail: item.fromEmail,
    smtpTestStatus: status.smtpTestStatus,
    smtpAcceptedAt: status.smtpAcceptedAt,
    updatedAt: item.updatedAt,
  };
}

function auditFrom(item: Record<string, unknown>): AuditEntry | null {
  if (typeof item.sk !== "string" || typeof item.action !== "string" || typeof item.actorSub !== "string") {
    return null;
  }
  if (item.outcome !== "ok" && item.outcome !== "failed") return null;
  const at = item.sk.slice(0, 24);
  return {
    at,
    action: item.action,
    outcome: item.outcome,
    actorSub: item.actorSub,
    ...(typeof item.target === "string" ? { target: item.target } : {}),
  };
}

export function marketingStore(tableName: string, dynamo: MarketingDynamo): MarketingStore {
  const key = (pk: string, sk: string) => ({
    TableName: tableName,
    Key: { pk, sk },
  });

  return {
    async getSettings() {
      const result = await dynamo.get(key("SETTINGS", "CURRENT"));
      const item = result.Item;
      if (item && Object.prototype.hasOwnProperty.call(item, "password")) {
        const cleaned: Record<string, unknown> = { ...item, passwordSet: false };
        delete cleaned.password;
        await dynamo.put({ TableName: tableName, Item: cleaned });
        return settingsFrom(cleaned);
      }
      return settingsFrom(item);
    },
    async saveSettings(settings) {
      await dynamo.put({
        TableName: tableName,
        Item: {
          pk: "SETTINGS",
          sk: "CURRENT",
          host: settings.host,
          port: settings.port,
          username: settings.username,
          passwordSet: settings.passwordSet,
          updatedAt: settings.updatedAt,
          updatedBy: settings.updatedBy,
        },
      });
    },
    async listSenders() {
      const result = await dynamo.query({
        TableName: tableName,
        KeyConditionExpression: "#pk = :pk",
        ExpressionAttributeNames: { "#pk": "pk" },
        ExpressionAttributeValues: { ":pk": "SENDER" },
        Limit: SENDER_PAGE,
      });
      return (result.Items ?? []).map(senderFrom).filter((sender): sender is Sender => sender !== null);
    },
    async getSender(id) {
      const result = await dynamo.get(key("SENDER", id));
      return senderFrom(result.Item);
    },
    async saveSender(sender) {
      await dynamo.put({
        TableName: tableName,
        Item: {
          pk: "SENDER",
          sk: sender.id,
          fromName: sender.fromName,
          fromEmail: sender.fromEmail,
          smtpTestStatus: sender.smtpTestStatus,
          smtpAcceptedAt: sender.smtpAcceptedAt,
          updatedAt: sender.updatedAt,
        },
      });
    },
    async deleteSender(id) {
      try {
        await dynamo.delete({
          ...key("SENDER", id),
          ConditionExpression: "attribute_exists(pk)",
        });
        return true;
      } catch (error) {
        if (error instanceof Error && error.name === "ConditionalCheckFailedException") return false;
        throw error;
      }
    },
    async getAllowlist() {
      const result = await dynamo.get(key("ALLOWLIST", "CURRENT"));
      const emails = result.Item?.emails;
      if (!Array.isArray(emails)) return [];
      return emails.filter((email): email is string => typeof email === "string");
    },
    async saveAllowlist(emails, updatedAt, updatedBy) {
      await dynamo.put({
        TableName: tableName,
        Item: { pk: "ALLOWLIST", sk: "CURRENT", emails, updatedAt, updatedBy },
      });
    },
    async addAudit(entry) {
      const expiresAt = Math.floor(Date.parse(entry.at) / 1000) + MARKETING_RETENTION_SECONDS;
      await dynamo.put({
        TableName: tableName,
        Item: {
          pk: "AUDIT",
          sk: `${entry.at}#${crypto.randomUUID()}`,
          action: entry.action,
          outcome: entry.outcome,
          actorSub: entry.actorSub,
          ...(entry.target ? { target: entry.target } : {}),
          expiresAt,
        },
      });
    },
    async listAudit() {
      const result = await dynamo.query({
        TableName: tableName,
        KeyConditionExpression: "#pk = :pk",
        ExpressionAttributeNames: { "#pk": "pk" },
        ExpressionAttributeValues: { ":pk": "AUDIT" },
        ScanIndexForward: false,
        Limit: AUDIT_PAGE,
      });
      return (result.Items ?? []).map(auditFrom).filter((entry): entry is AuditEntry => entry !== null);
    },
    async addTest(entry) {
      const expiresAt = Math.floor(Date.parse(entry.createdAt) / 1000) + MARKETING_RETENTION_SECONDS;
      await dynamo.put({
        TableName: tableName,
        Item: {
          pk: "TEST",
          sk: entry.id,
          to: entry.to,
          senderId: entry.senderId,
          outcome: entry.outcome,
          createdAt: entry.createdAt,
          expiresAt,
        },
      });
    },
  };
}

export function createDynamoMarketingStore(tableName: string): MarketingStore {
  const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient({}));
  return marketingStore(tableName, {
    get: (input) => dynamo.send(new GetCommand(input as never)),
    put: (input) => dynamo.send(new PutCommand(input as never)),
    query: (input) => dynamo.send(new QueryCommand(input as never)),
    delete: (input) => dynamo.send(new DeleteCommand(input as never)),
  });
}
