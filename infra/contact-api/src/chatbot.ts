import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { GREETING } from "../../../src/lib/chatbot/copy";
import { acceptEnquiry, interpretRequirement, type EnquiryInterpretation } from "../../../src/lib/chatbot/enquiry";
import { selectInference } from "../../../src/lib/chatbot/inference";
import {
  closePatch,
  visitorActivityFields,
  withinMessageGap,
  type ChatPatch,
} from "../../../src/lib/chatbot/lifecycle";
import { newOutboxRecord, type OutboxRecord } from "../../../src/lib/chatbot/outbox";
import { composeEnquiryReply, type EnquiryTurn } from "../../../src/lib/chatbot/respond";
import {
  CHAT_ACTIVE,
  CHAT_EMAIL_PENDING,
  MAX_CHAT_BODY_BYTES,
  MAX_CHAT_ITEM_BYTES,
  MAX_VISITOR_MESSAGES,
  chatItemByteSize,
  inactivityDeadline,
  isContactNotificationStatus,
  publicConversationStatus,
  publicEmailStatus,
  type ChatMessage,
  type ChatRecord,
} from "../../../src/lib/chatbot/types";
import { chatMessageSchema, formatVisitorErrors, visitorDetailsSchema } from "../../../src/lib/chatbot/visitor";
import { expiresAtEpoch, type ContactHttpEvent } from "./process-enquiry";

export type ChatPatchOptions = {
  dueBefore?: string;
  expectedClosureGeneration?: number;
  expectedActivityVersion?: number;
  expiresAt?: number;
};

export type ChatAppendFields = {
  lastMessageAt: string;
  lastActivityAt: string;
  notificationDueAt: string;
  updatedAt: string;
  visitorMessageCount: number;
  activityVersion: number;
  expectedActivityVersion: number;
};

export type ChatStore = {
  insert(record: ChatRecord): Promise<"created" | "duplicate" | "rejected">;
  read(conversationId: string): Promise<ChatRecord | null>;
  applyPatch(
    conversationId: string,
    expectedStatus: string,
    patch: ChatPatch,
    options?: ChatPatchOptions,
  ): Promise<"updated" | "conflict">;
  appendMessages(
    conversationId: string,
    tokenHash: string,
    messages: ChatMessage[],
    fields: ChatAppendFields,
  ): Promise<"updated" | "conflict" | "too_large">;
  listDue(status: string, dueBefore: string, limit: number): Promise<ChatRecord[]>;
  /**
   * Updates the conversation and inserts its outbox row together.
   * A failed condition writes neither.
   */
  completeWithOutbox(
    conversationId: string,
    expectedStatus: string,
    patch: ChatPatch,
    options?: ChatPatchOptions,
  ): Promise<"updated" | "conflict">;
};

export type ChatDeps = {
  store: ChatStore;
  now?: () => Date;
  newId?: () => string;
  newToken?: () => string;
  newOwner?: () => string;
  sendMail?: (record: ChatRecord) => Promise<void>;
  chatbotEnabled?: boolean;
  emailDeliveryEnabled?: boolean;
  compose?: (history: EnquiryTurn[], message: string) => Promise<string>;
  interpret?: (description: string) => Promise<EnquiryInterpretation>;
};

type ApiResult = { statusCode: number; headers: Record<string, string>; body: string };

const jsonHeaders = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
};

function json(statusCode: number, body: Record<string, unknown>): ApiResult {
  return { statusCode, headers: jsonHeaders, body: JSON.stringify(body) };
}

function header(event: ContactHttpEvent, name: string): string | undefined {
  for (const [key, value] of Object.entries(event.headers ?? {})) {
    if (key.toLowerCase() === name && typeof value === "string") return value;
  }
  return undefined;
}

export function requestPath(event: ContactHttpEvent): string {
  const raw = event.rawPath || event.requestContext?.http?.path || "";
  if (raw.length > 1 && raw.endsWith("/")) return raw.slice(0, -1);
  return raw;
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function tokenMatches(record: ChatRecord, token: string): boolean {
  const actual = Buffer.from(record.tokenHash, "hex");
  const offered = Buffer.from(hashToken(token), "hex");
  if (actual.length !== offered.length || actual.length === 0) return false;
  return timingSafeEqual(actual, offered);
}

function errorName(error: unknown): string {
  return error instanceof Error && error.name ? error.name : "Error";
}

export function publicConversation(record: ChatRecord) {
  return {
    conversationId: record.conversationId,
    status: publicConversationStatus(record.notificationStatus),
    emailDeliveryStatus: publicEmailStatus(record.notificationStatus),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    lastMessageAt: record.lastMessageAt,
    closedAt: record.closedAt,
    reopenedAt: record.reopenedAt,
    closureReason: record.closureReason,
    companyName: record.companyName,
    messages: record.messages.map((message) => ({
      messageId: message.messageId,
      role: message.role,
      content: message.content,
      createdAt: message.createdAt,
    })),
    ...(record.enquiry ? { enquiry: record.enquiry } : {}),
  };
}

function readBody(event: ContactHttpEvent): { ok: true; value: unknown } | { ok: false; result: ApiResult } {
  const contentType = header(event, "content-type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) {
    return { ok: false, result: json(415, { ok: false, error: "unsupported_media" }) };
  }
  const declared = Number(header(event, "content-length"));
  if (Number.isFinite(declared) && declared > MAX_CHAT_BODY_BYTES) {
    return { ok: false, result: json(413, { ok: false, error: "too_large" }) };
  }
  const encoded = event.isBase64Encoded ? Buffer.from(event.body ?? "", "base64").toString("utf8") : (event.body ?? "");
  if (Buffer.byteLength(encoded, "utf8") > MAX_CHAT_BODY_BYTES) {
    return { ok: false, result: json(413, { ok: false, error: "too_large" }) };
  }
  try {
    return { ok: true, value: JSON.parse(encoded) as unknown };
  } catch {
    return { ok: false, result: json(400, { ok: false, error: "invalid_json" }) };
  }
}

async function defaultCompose(history: EnquiryTurn[], message: string): Promise<string> {
  return composeEnquiryReply(history, message).text;
}

async function authorised(store: ChatStore, conversationId: string, token: string): Promise<ChatRecord | null> {
  const record = await store.read(conversationId);
  if (!record || !tokenMatches(record, token)) return null;
  return record;
}

export async function sweepChat(deps: ChatDeps): Promise<{ closed: number; emailed: number; held: number }> {
  const now = (deps.now ?? (() => new Date()))();
  const summary = { closed: 0, emailed: 0, held: 0 };
  const active = await deps.store.listDue(CHAT_ACTIVE, now.toISOString(), 20);
  for (const record of active) {
    const patch = closePatch(record, now, "INACTIVITY");
    if (!patch) continue;
    const updated = await deps.store.completeWithOutbox(record.conversationId, CHAT_ACTIVE, patch, {
      dueBefore: now.toISOString(),
      expectedClosureGeneration: record.closureGeneration,
      expectedActivityVersion: record.activityVersion,
      expiresAt: record.expiresAt,
    });
    if (updated !== "updated") continue;
    summary.closed += 1;
    summary.held += 1;
  }
  return summary;
}

export type MemoryChatStore = ChatStore & {
  outboxRecords(): OutboxRecord[];
};

export function createMemoryChatStore(seed: ChatRecord[] = []): MemoryChatStore {
  const rows = new Map(seed.map((record) => [record.conversationId, structuredClone(record)]));
  const outbox = new Map<string, OutboxRecord>();
  return {
    outboxRecords() {
      return [...outbox.values()].map((record) => structuredClone(record));
    },
    async insert(record) {
      if (isContactNotificationStatus(record.notificationStatus)) return "rejected";
      if (rows.has(record.conversationId)) return "duplicate";
      rows.set(record.conversationId, structuredClone(record));
      return "created";
    },
    async read(conversationId) {
      const found = rows.get(conversationId);
      return found ? structuredClone(found) : null;
    },
    async applyPatch(conversationId, expectedStatus, patch, options) {
      const current = rows.get(conversationId);
      if (!current || current.notificationStatus !== expectedStatus) return "conflict";
      if (isContactNotificationStatus(patch.notificationStatus)) return "conflict";
      if (options?.dueBefore && current.notificationDueAt > options.dueBefore) return "conflict";
      if (options?.expectedClosureGeneration !== undefined && current.closureGeneration !== options.expectedClosureGeneration) {
        return "conflict";
      }
      if (options?.expectedActivityVersion !== undefined && current.activityVersion !== options.expectedActivityVersion) {
        return "conflict";
      }
      const next = { ...current, ...patch };
      if (patch.sendingOwner === undefined && Object.prototype.hasOwnProperty.call(patch, "sendingOwner")) {
        delete next.sendingOwner;
      }
      rows.set(conversationId, next);
      return "updated";
    },
    async completeWithOutbox(conversationId, expectedStatus, patch, options) {
      if (patch.notificationStatus !== CHAT_EMAIL_PENDING || isContactNotificationStatus(patch.notificationStatus)) {
        return "conflict";
      }
      const current = rows.get(conversationId);
      if (!current || current.notificationStatus !== expectedStatus) return "conflict";
      if (options?.dueBefore && current.notificationDueAt > options.dueBefore) return "conflict";
      if (options?.expectedClosureGeneration !== undefined && current.closureGeneration !== options.expectedClosureGeneration) {
        return "conflict";
      }
      if (options?.expectedActivityVersion !== undefined && current.activityVersion !== options.expectedActivityVersion) {
        return "conflict";
      }
      if (typeof patch.closureGeneration !== "number") return "conflict";
      const created = newOutboxRecord({
        conversationId,
        closureGeneration: patch.closureGeneration,
        expiresAt: options?.expiresAt ?? current.expiresAt,
        now: patch.updatedAt ?? patch.notificationDueAt ?? current.updatedAt,
      });
      if (outbox.has(created.outboxKey)) return "conflict";
      const next = { ...current, ...patch };
      if (patch.sendingOwner === undefined && Object.prototype.hasOwnProperty.call(patch, "sendingOwner")) {
        delete next.sendingOwner;
      }
      outbox.set(created.outboxKey, created);
      rows.set(conversationId, next);
      return "updated";
    },
    async appendMessages(conversationId, tokenHash, messages, fields) {
      const current = rows.get(conversationId);
      if (!current || current.notificationStatus !== CHAT_ACTIVE || current.tokenHash !== tokenHash) return "conflict";
      if (current.activityVersion !== fields.expectedActivityVersion) return "conflict";
      const next: ChatRecord = {
        ...current,
        messages: [...current.messages, ...messages],
        lastMessageAt: fields.lastMessageAt,
        lastActivityAt: fields.lastActivityAt,
        notificationDueAt: fields.notificationDueAt,
        updatedAt: fields.updatedAt,
        visitorMessageCount: fields.visitorMessageCount,
        activityVersion: fields.activityVersion,
      };
      if (chatItemByteSize(next) > MAX_CHAT_ITEM_BYTES) return "too_large";
      rows.set(conversationId, next);
      return "updated";
    },
    listDue(status, dueBefore, limit) {
      const found = [...rows.values()]
        .filter((record) => record.notificationStatus === status && record.notificationDueAt <= dueBefore)
        .slice(0, limit)
        .map((record) => structuredClone(record));
      return Promise.resolve(found);
    },
  };
}

function bearerToken(event: ContactHttpEvent): string {
  const authorization = header(event, "authorization") ?? "";
  const bearer = /^Bearer\s+(\S+)$/i.exec(authorization.trim());
  if (bearer) return bearer[1] ?? "";
  return header(event, "x-chat-token") ?? "";
}

export async function handleChat(event: ContactHttpEvent, deps: ChatDeps): Promise<ApiResult> {
  const path = requestPath(event);
  const method = (event.requestContext?.http?.method ?? "POST").toUpperCase();
  const createsVisitorContent = method === "POST" && (path === "/chat/start" || path === "/chat/message");
  if (!deps.chatbotEnabled && createsVisitorContent) return json(404, { ok: false, error: "not_found" });
  try {
    if (method === "GET" && path === "/chat/status") return await readStatus(event, deps);
    if (method !== "POST") return json(404, { ok: false, error: "not_found" });
    const parsed = readBody(event);
    if (!parsed.ok) return parsed.result;
    if (path === "/chat/start") return await createConversation(parsed.value, deps);
    if (path === "/chat/message") return await postMessage(parsed.value, deps);
    if (path === "/chat/checkpoint") return await checkpoint(parsed.value, deps);
    if (path === "/chat/complete") return await endConversation(parsed.value, deps);
    if (path === "/chat/interpret") return await interpretEnquiry(parsed.value, deps);
    return json(404, { ok: false, error: "not_found" });
  } catch (error) {
    console.error("Chat request failed", errorName(error));
    return json(500, { ok: false, error: "unavailable" });
  }
}

async function createConversation(body: unknown, deps: ChatDeps): Promise<ApiResult> {
  const parsed = visitorDetailsSchema.safeParse(body);
  if (!parsed.success) {
    return json(400, { ok: false, error: "invalid_visitor", errors: formatVisitorErrors(parsed.error) });
  }
  if (parsed.data.companyWebsite?.trim()) {
    return json(400, { ok: false, error: "invalid_visitor" });
  }
  const now = (deps.now ?? (() => new Date()))();
  const at = now.toISOString();
  const conversationId = (deps.newId ?? randomUUID)();
  const token = deps.newToken ? deps.newToken() : randomBytes(32).toString("base64url");
  const companyName = parsed.data.companyName.trim() ? parsed.data.companyName.trim() : null;
  const record: ChatRecord = {
    conversationId,
    tokenHash: hashToken(token),
    name: parsed.data.name,
    email: parsed.data.email.toLowerCase(),
    phone: parsed.data.phone,
    companyName,
    notificationStatus: CHAT_ACTIVE,
    notificationDueAt: inactivityDeadline(at),
    createdAt: at,
    updatedAt: at,
    lastMessageAt: at,
    lastActivityAt: null,
    activityVersion: 0,
    expiresAt: expiresAtEpoch(now),
    closedAt: null,
    reopenedAt: null,
    closureReason: null,
    closureGeneration: 0,
    emailedGeneration: 0,
    emailAttemptCount: 0,
    messages: [
      {
        messageId: randomUUID(),
        role: "assistant",
        content: GREETING,
        createdAt: at,
        sequence: 1,
      },
    ],
    visitorMessageCount: 0,
  };
  await deps.store.insert(record);
  return json(201, { ok: true, token, conversation: publicConversation(record) });
}

async function loadAuthorised(body: unknown, deps: ChatDeps): Promise<{ record: ChatRecord; token: string } | ApiResult> {
  const conversationId = typeof body === "object" && body && "conversationId" in body ? String(body.conversationId) : "";
  const token = typeof body === "object" && body && "token" in body ? String(body.token) : "";
  if (!/^[0-9a-f-]{36}$/i.test(conversationId) || token.length < 20) {
    return json(404, { ok: false, error: "not_found" });
  }
  const record = await authorised(deps.store, conversationId, token);
  if (!record) return json(404, { ok: false, error: "not_found" });
  return { record, token };
}

function isResult(value: { record: ChatRecord; token: string } | ApiResult): value is ApiResult {
  return "statusCode" in value;
}

async function postMessage(body: unknown, deps: ChatDeps): Promise<ApiResult> {
  const parsed = chatMessageSchema.safeParse(body);
  if (!parsed.success) return json(400, { ok: false, error: "invalid_message" });
  const loaded = await loadAuthorised(body, deps);
  if (isResult(loaded)) return loaded;
  let record = loaded.record;
  const now = (deps.now ?? (() => new Date()))();
  const expired = closePatch(record, now, "INACTIVITY");
  if (expired) {
    const closed = await deps.store.completeWithOutbox(record.conversationId, CHAT_ACTIVE, expired, {
      dueBefore: now.toISOString(),
      expectedClosureGeneration: record.closureGeneration,
      expectedActivityVersion: record.activityVersion,
      expiresAt: record.expiresAt,
    });
    if (closed === "updated") {
      return json(409, { ok: false, error: "closed", conversation: publicConversation({ ...record, ...expired }) });
    }
    const again = await deps.store.read(record.conversationId);
    if (!again || again.notificationStatus !== CHAT_ACTIVE) {
      return json(409, { ok: false, error: "closed" });
    }
    record = again;
  }
  if (record.notificationStatus !== CHAT_ACTIVE) {
    return json(409, { ok: false, error: "closed", conversation: publicConversation(record) });
  }
  const existing = record.messages.find((message) => message.messageId === parsed.data.clientMessageId);
  if (existing) return json(200, { ok: true, conversation: publicConversation(record) });
  if (withinMessageGap(record, now)) return json(429, { ok: false, error: "rate_limited" });
  if (record.visitorMessageCount >= MAX_VISITOR_MESSAGES) {
    return json(409, { ok: false, error: "limit_reached" });
  }
  const compose = deps.compose ?? defaultCompose;
  const history: EnquiryTurn[] = record.messages.map((message) => ({ role: message.role, content: message.content }));
  const reply = await compose(history, parsed.data.message);
  // The visitor message time is fixed before the reply is composed. An assistant
  // reply must not move the inactivity deadline.
  const at = now.toISOString();
  const activity = visitorActivityFields(record, at);
  const visitor: ChatMessage = {
    messageId: parsed.data.clientMessageId,
    role: "visitor",
    content: parsed.data.message,
    createdAt: at,
    sequence: record.messages.length + 1,
  };
  const assistant: ChatMessage = {
    messageId: randomUUID(),
    role: "assistant",
    content: reply,
    createdAt: at,
    sequence: record.messages.length + 2,
  };
  const next: ChatRecord = {
    ...record,
    messages: [...record.messages, visitor, assistant],
    lastMessageAt: activity.lastMessageAt,
    lastActivityAt: activity.lastActivityAt,
    notificationDueAt: activity.notificationDueAt,
    updatedAt: at,
    visitorMessageCount: record.visitorMessageCount + 1,
    activityVersion: activity.activityVersion,
  };
  if (chatItemByteSize(next) > MAX_CHAT_ITEM_BYTES) {
    return json(413, { ok: false, error: "transcript_too_large" });
  }
  const appended = await deps.store.appendMessages(record.conversationId, record.tokenHash, [visitor, assistant], {
    lastMessageAt: activity.lastMessageAt,
    lastActivityAt: activity.lastActivityAt,
    notificationDueAt: activity.notificationDueAt,
    updatedAt: at,
    visitorMessageCount: next.visitorMessageCount,
    activityVersion: activity.activityVersion,
    expectedActivityVersion: record.activityVersion,
  });
  if (appended === "too_large") return json(413, { ok: false, error: "transcript_too_large" });
  if (appended !== "updated") {
    const fresh = await deps.store.read(record.conversationId);
    if (fresh?.messages.some((message) => message.messageId === parsed.data.clientMessageId)) {
      return json(200, { ok: true, conversation: publicConversation(fresh) });
    }
    return json(409, { ok: false, error: "closed" });
  }
  return json(200, { ok: true, conversation: publicConversation(next) });
}

async function checkpoint(body: unknown, deps: ChatDeps): Promise<ApiResult> {
  const loaded = await loadAuthorised(body, deps);
  if (isResult(loaded)) return loaded;
  const record = loaded.record;
  if (record.notificationStatus !== CHAT_ACTIVE) {
    return json(200, { ok: true, conversation: publicConversation(record) });
  }
  const now = (deps.now ?? (() => new Date()))();
  const patch = closePatch(record, now, "INACTIVITY");
  if (!patch) return json(200, { ok: true, conversation: publicConversation(record) });
  await deps.store.completeWithOutbox(record.conversationId, CHAT_ACTIVE, patch, {
    dueBefore: now.toISOString(),
    expectedClosureGeneration: record.closureGeneration,
    expectedActivityVersion: record.activityVersion,
    expiresAt: record.expiresAt,
  });
  const fresh = (await deps.store.read(record.conversationId)) ?? record;
  return json(200, { ok: true, conversation: publicConversation(fresh) });
}

async function readStatus(event: ContactHttpEvent, deps: ChatDeps): Promise<ApiResult> {
  const conversationId = event.queryStringParameters?.conversationId ?? "";
  const token = bearerToken(event);
  if (!/^[0-9a-f-]{36}$/i.test(conversationId) || token.length < 20) {
    return json(404, { ok: false, error: "not_found" });
  }
  const record = await authorised(deps.store, conversationId, token);
  if (!record) return json(404, { ok: false, error: "not_found" });
  return json(200, { ok: true, conversation: publicConversation(record) });
}

async function defaultInterpret(description: string): Promise<EnquiryInterpretation> {
  const selection = selectInference({
    provider: process.env.CHATBOT_INFERENCE_PROVIDER,
    baseUrl: process.env.CHATBOT_INFERENCE_BASE_URL,
    apiKey: process.env.CHATBOT_INFERENCE_API_KEY,
    model: process.env.CHATBOT_INFERENCE_MODEL,
  });
  const complete = selection.available
    ? (system: string, user: string) => selection.provider.complete({ system, messages: [{ role: "user", content: user }] })
    : undefined;
  return interpretRequirement(description, complete);
}

async function interpretEnquiry(body: unknown, deps: ChatDeps): Promise<ApiResult> {
  const loaded = await loadAuthorised(body, deps);
  if (isResult(loaded)) return loaded;
  const description = body && typeof body === "object" && "description" in body ? String(body.description ?? "") : "";
  if (!description.trim() || description.length > 2_000) return json(400, { ok: false, error: "invalid_enquiry" });
  if (body && typeof body === "object" && ("visitorId" in body || "sessionId" in body || "eventId" in body)) {
    return json(400, { ok: false, error: "invalid_enquiry" });
  }
  const interpret = deps.interpret ?? defaultInterpret;
  const interpretation = await interpret(description.trim());
  return json(200, { ok: true, interpretation });
}

async function endConversation(body: unknown, deps: ChatDeps): Promise<ApiResult> {
  const loaded = await loadAuthorised(body, deps);
  if (isResult(loaded)) return loaded;
  let record = loaded.record;
  const now = (deps.now ?? (() => new Date()))();
  if (body && typeof body === "object" && ("visitorId" in body || "sessionId" in body || "eventId" in body)) {
    return json(400, { ok: false, error: "invalid_enquiry" });
  }
  const supplied = body && typeof body === "object" && "enquiry" in body ? body.enquiry : undefined;
  const enquiry = supplied === undefined ? null : acceptEnquiry(supplied, now.toISOString());
  if (supplied !== undefined && !enquiry) return json(400, { ok: false, error: "invalid_enquiry" });
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const patch = closePatch(record, now, "MANUAL");
    if (!patch) return json(200, { ok: true, conversation: publicConversation(record) });
    if (enquiry) patch.enquiry = enquiry;
    const updated = await deps.store.completeWithOutbox(record.conversationId, CHAT_ACTIVE, patch, {
      expectedClosureGeneration: record.closureGeneration,
      expectedActivityVersion: record.activityVersion,
      expiresAt: record.expiresAt,
    });
    if (updated === "updated") {
      const closed = { ...record, ...patch };
      const fresh = (await deps.store.read(record.conversationId)) ?? closed;
      return json(200, { ok: true, conversation: publicConversation(fresh) });
    }
    const fresh = await deps.store.read(record.conversationId);
    if (!fresh) return json(404, { ok: false, error: "not_found" });
    if (fresh.notificationStatus !== CHAT_ACTIVE) {
      return json(200, { ok: true, conversation: publicConversation(fresh) });
    }
    record = fresh;
  }
  return json(409, { ok: false, error: "closed" });
}

export function chatEnabledFromEnv(): boolean {
  return process.env.CHATBOT_ENABLED === "true";
}
