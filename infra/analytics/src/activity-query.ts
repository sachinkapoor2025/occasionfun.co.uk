/**
 * Read visitor-day and page-view rows through their day indexes.
 * VisitorsTable by-activity-day: partition day, sort visitorId.
 * PageViewsTable by-event-day: partition eventDay, sort eventSort.
 * The page-view index projection is fixed. visitorId is available because it
 * is the table key. eventType, activeMs, action, and osCategory are loaded
 * from the base table. Page-view bounds exclude ID# guard rows. No Scan.
 */

import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  BatchGetCommand,
  DynamoDBDocumentClient,
  QueryCommand,
  type BatchGetCommandInput,
  type QueryCommandInput,
} from "@aws-sdk/lib-dynamodb";
import { journeyBounds } from "@/lib/analytics/dates";

export const ACTIVITY_INDEX_PAGE = 100;
export const ACTIVITY_DAY_PAGE_CAP = 10;
export const VISITOR_DAY_INDEX = "by-activity-day";
export const PAGE_VIEW_INDEX = "by-event-day";
const PAGE_VIEW_DETAIL_FIELDS = ["eventType", "activeMs", "action", "osCategory"] as const;

export type ActivityDayPage = {
  items: readonly Record<string, unknown>[];
  truncated: boolean;
};

export type ProfileRead = {
  profiles: ReadonlyMap<string, string>;
  missing: ReadonlySet<string>;
  unprocessed: readonly string[];
};

export type ActivityStore = {
  pageViews(day: string): Promise<ActivityDayPage>;
  visitorDays(day: string): Promise<ActivityDayPage>;
  profiles(ids: readonly string[]): Promise<ProfileRead>;
};

export class ActivityStoreError extends Error {
  constructor() {
    super("activity_query_failed");
    this.name = "ActivityStoreError";
  }
}

export function pageViewQueryInput(tableName: string, day: string): QueryCommandInput {
  const bounds = journeyBounds(day, day);
  return {
    TableName: tableName,
    IndexName: PAGE_VIEW_INDEX,
    KeyConditionExpression: "eventDay = :day AND eventSort BETWEEN :start AND :end",
    ExpressionAttributeValues: {
      ":day": day,
      ":start": bounds.start,
      ":end": bounds.endInclusive,
    },
    ProjectionExpression:
      "eventDay, eventSort, pagePath, #source, referrerHost, deviceCategory, browserCategory, occurredAt, expiresAt, visitorId",
    ExpressionAttributeNames: { "#source": "source" },
    Limit: ACTIVITY_INDEX_PAGE,
  };
}

export function visitorDayQueryInput(tableName: string, day: string): QueryCommandInput {
  return {
    TableName: tableName,
    IndexName: VISITOR_DAY_INDEX,
    KeyConditionExpression: "#day = :day",
    ExpressionAttributeNames: { "#day": "day", "#source": "source" },
    ExpressionAttributeValues: { ":day": day },
    ProjectionExpression: "#day, itemKey, firstSeenDay, newVisitor, #source, landingPath, lastEventAt, dayFirstAt, expiresAt, visitorId",
    Limit: ACTIVITY_INDEX_PAGE,
  };
}

export function pageViewDetailBatchInput(
  tableName: string,
  keys: ReadonlyArray<{ visitorId: string; eventSort: string }>,
): BatchGetCommandInput {
  return {
    RequestItems: {
      [tableName]: {
        Keys: keys.map((key) => ({ visitorId: key.visitorId, eventSort: key.eventSort })),
        ProjectionExpression: "visitorId, eventSort, eventType, activeMs, #action, osCategory",
        ExpressionAttributeNames: { "#action": "action" },
      },
    },
  };
}

export function mergePageViewDetails(
  items: readonly Record<string, unknown>[],
  details: readonly Record<string, unknown>[],
): Record<string, unknown>[] {
  const extra = new Map<string, Record<string, unknown>>();
  for (const detail of details) {
    if (typeof detail.visitorId !== "string" || typeof detail.eventSort !== "string") continue;
    extra.set(`${detail.visitorId}\u0000${detail.eventSort}`, detail);
  }
  return items.map((item) => {
    if (typeof item.visitorId !== "string" || typeof item.eventSort !== "string") return { ...item };
    const detail = extra.get(`${item.visitorId}\u0000${item.eventSort}`);
    if (!detail) return { ...item };
    const merged = { ...item };
    for (const field of PAGE_VIEW_DETAIL_FIELDS) {
      if (detail[field] !== undefined) merged[field] = detail[field];
    }
    return merged;
  });
}

export function profileBatchInput(tableName: string, ids: readonly string[]): BatchGetCommandInput {
  return {
    RequestItems: {
      [tableName]: {
        Keys: ids.map((visitorId) => ({ visitorId, itemKey: "PROFILE" })),
        ProjectionExpression: "visitorId, firstSeenDay",
      },
    },
  };
}

async function queryAll(
  client: DynamoDBDocumentClient,
  input: QueryCommandInput,
): Promise<ActivityDayPage> {
  const items: Record<string, unknown>[] = [];
  let startKey: QueryCommandInput["ExclusiveStartKey"];
  let pages = 0;
  do {
    pages += 1;
    if (pages > ACTIVITY_DAY_PAGE_CAP) return { items, truncated: true };
    const result = await client.send(new QueryCommand({ ...input, ExclusiveStartKey: startKey }));
    items.push(...((result.Items ?? []) as Record<string, unknown>[]));
    startKey = result.LastEvaluatedKey;
  } while (startKey);
  return { items, truncated: false };
}

export function documentActivityStore(
  visitorsTable: string,
  pageViewsTable: string,
  client = DynamoDBDocumentClient.from(new DynamoDBClient({})),
): ActivityStore {
  return {
    async pageViews(day) {
      try {
        const page = await queryAll(client, pageViewQueryInput(pageViewsTable, day));
        return { items: await readPageViewDetails(client, pageViewsTable, page.items), truncated: page.truncated };
      } catch (error) {
        if (error instanceof ActivityStoreError) throw error;
        throw new ActivityStoreError();
      }
    },
    async visitorDays(day) {
      try {
        return await queryAll(client, visitorDayQueryInput(visitorsTable, day));
      } catch (error) {
        if (error instanceof ActivityStoreError) throw error;
        throw new ActivityStoreError();
      }
    },
    async profiles(ids) {
      try {
        return await readProfiles(client, visitorsTable, ids);
      } catch (error) {
        if (error instanceof ActivityStoreError) throw error;
        throw new ActivityStoreError();
      }
    },
  };
}

function pageViewDetailKeys(
  items: readonly Record<string, unknown>[],
): Array<{ visitorId: string; eventSort: string }> {
  const seen = new Set<string>();
  const keys: Array<{ visitorId: string; eventSort: string }> = [];
  for (const item of items) {
    if (typeof item.visitorId !== "string" || typeof item.eventSort !== "string") continue;
    const id = `${item.visitorId}\u0000${item.eventSort}`;
    if (seen.has(id)) continue;
    seen.add(id);
    keys.push({ visitorId: item.visitorId, eventSort: item.eventSort });
  }
  return keys;
}

async function readPageViewDetails(
  client: DynamoDBDocumentClient,
  tableName: string,
  items: readonly Record<string, unknown>[],
): Promise<Record<string, unknown>[]> {
  const keys = pageViewDetailKeys(items);
  const details: Record<string, unknown>[] = [];
  let pending = keys;
  for (let attempt = 0; attempt < 3 && pending.length > 0; attempt += 1) {
    const again: Array<{ visitorId: string; eventSort: string }> = [];
    for (let index = 0; index < pending.length; index += 100) {
      const chunk = pending.slice(index, index + 100);
      const result = await client.send(new BatchGetCommand(pageViewDetailBatchInput(tableName, chunk)));
      details.push(...((result.Responses?.[tableName] ?? []) as Record<string, unknown>[]));
      const leftover = result.UnprocessedKeys?.[tableName]?.Keys ?? [];
      for (const key of leftover) {
        if (
          key &&
          typeof key === "object" &&
          "visitorId" in key &&
          "eventSort" in key &&
          typeof key.visitorId === "string" &&
          typeof key.eventSort === "string"
        ) {
          again.push({ visitorId: key.visitorId, eventSort: key.eventSort });
        }
      }
    }
    pending = again;
  }
  if (pending.length > 0) throw new ActivityStoreError();
  return mergePageViewDetails(items, details);
}

async function readProfiles(
  client: DynamoDBDocumentClient,
  tableName: string,
  ids: readonly string[],
): Promise<ProfileRead> {
  const profiles = new Map<string, string>();
  const missing = new Set(ids);
  let pending = [...ids];
  for (let attempt = 0; attempt < 3 && pending.length > 0; attempt += 1) {
    const again: string[] = [];
    for (let index = 0; index < pending.length; index += 100) {
      const chunk = pending.slice(index, index + 100);
      const result = await client.send(new BatchGetCommand(profileBatchInput(tableName, chunk)));
      const rows = result.Responses?.[tableName] ?? [];
      for (const item of rows) {
        if (typeof item.visitorId === "string" && typeof item.firstSeenDay === "string") {
          profiles.set(item.visitorId, item.firstSeenDay);
          missing.delete(item.visitorId);
        }
      }
      const leftover = result.UnprocessedKeys?.[tableName]?.Keys ?? [];
      for (const key of leftover) {
        if (key && typeof key === "object" && "visitorId" in key && typeof key.visitorId === "string") {
          again.push(key.visitorId);
        }
      }
    }
    pending = again;
  }
  return { profiles, missing, unprocessed: pending };
}
