/**
 * Atomic country session counters.
 * One transaction inserts a same-day guard and adds 1 to the country counter.
 * A second request for that guard is acknowledged and does not add again.
 * The guard stores a hash, a metric name, and an expiry. It does not store
 * the browser's dedup key, an address, a name, or an email address.
 */

import { DynamoDBClient, TransactionCanceledException } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  TransactWriteCommand,
  type TransactWriteCommandInput,
} from "@aws-sdk/lib-dynamodb";
import { SESSION_GUARD_METRIC, type AggregateMeasurement } from "@/lib/analytics/aggregate";

export const COUNTER_UPDATE_EXPRESSION =
  "ADD #count :one SET #metric = :metric, #country = :country, #expiresAt = :expiresAt";

export type CounterUpdate = {
  TableName: string;
  Key: { statDay: string; statKey: string };
  UpdateExpression: string;
  ExpressionAttributeNames: Record<string, string>;
  ExpressionAttributeValues: Record<string, string | number>;
};

export type SessionCommit = {
  tableName: string;
  guard: { statDay: string; statKey: string; expiresAt: number };
  counter: CounterUpdate;
};

export type TrafficUpdate = {
  commit(input: SessionCommit): Promise<"stored" | "duplicate">;
};

export type StoreResult = "stored" | "duplicate" | "failed";

export function documentTrafficUpdates(
  client = DynamoDBDocumentClient.from(new DynamoDBClient({})),
): TrafficUpdate {
  return {
    async commit(input) {
      try {
        const command: TransactWriteCommandInput = {
          TransactItems: [
            {
              Update: {
                TableName: input.tableName,
                Key: { statDay: input.guard.statDay, statKey: input.guard.statKey },
                UpdateExpression: "SET #metric = :metric, #expiresAt = :expiresAt",
                ConditionExpression: "attribute_not_exists(#statKey)",
                ExpressionAttributeNames: {
                  "#metric": "metric",
                  "#expiresAt": "expiresAt",
                  "#statKey": "statKey",
                },
                ExpressionAttributeValues: {
                  ":metric": SESSION_GUARD_METRIC,
                  ":expiresAt": input.guard.expiresAt,
                },
              },
            },
            { Update: input.counter },
          ],
        };
        await client.send(new TransactWriteCommand(command));
        return "stored";
      } catch (error) {
        if (isDuplicateClaim(error)) return "duplicate";
        throw error;
      }
    },
  };
}

function isDuplicateClaim(error: unknown): boolean {
  if (!(error instanceof TransactionCanceledException)) return false;
  const reasons = error.CancellationReasons ?? [];
  const failed = reasons.filter((reason) => reason.Code === "ConditionalCheckFailed");
  const unexpected = reasons.filter(
    (reason) => reason.Code && reason.Code !== "ConditionalCheckFailed" && reason.Code !== "None",
  );
  return failed.length === 1 && unexpected.length === 0;
}

export async function storeAggregateMeasurement(
  tableName: string,
  measurement: AggregateMeasurement,
  dynamo: TrafficUpdate,
): Promise<StoreResult> {
  try {
    return await dynamo.commit({
      tableName,
      guard: {
        statDay: measurement.statDay,
        statKey: measurement.guardKey,
        expiresAt: measurement.guardExpiresAt,
      },
      counter: {
        TableName: tableName,
        Key: { statDay: measurement.statDay, statKey: measurement.counterKey },
        UpdateExpression: COUNTER_UPDATE_EXPRESSION,
        ExpressionAttributeNames: {
          "#count": "count",
          "#metric": "metric",
          "#country": "country",
          "#expiresAt": "expiresAt",
        },
        ExpressionAttributeValues: {
          ":one": 1,
          ":metric": "page_view",
          ":country": measurement.country,
          ":expiresAt": measurement.expiresAt,
        },
      },
    });
  } catch {
    return "failed";
  }
}
