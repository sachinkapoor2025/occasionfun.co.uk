/**
 * Atomic country page-view counters.
 * One UpdateItem adds 1 to the date-and-country counter.
 * There is no event id, so a lost response is not retried from here.
 * The stored attributes are the metric, country, count, and expiry.
 */

import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, UpdateCommand, type UpdateCommandInput } from "@aws-sdk/lib-dynamodb";
import type { AggregateMeasurement } from "@/lib/analytics/aggregate";

export const COUNTER_UPDATE_EXPRESSION =
  "ADD #count :one SET #metric = :metric, #country = :country, #expiresAt = :expiresAt";

export type CounterUpdate = {
  TableName: string;
  Key: { statDay: string; statKey: string };
  UpdateExpression: string;
  ExpressionAttributeNames: Record<string, string>;
  ExpressionAttributeValues: Record<string, string | number>;
};

export type TrafficUpdate = {
  update(input: CounterUpdate): Promise<void>;
};

export type StoreResult = "stored" | "failed";

export function documentTrafficUpdates(
  client = DynamoDBDocumentClient.from(new DynamoDBClient({})),
): TrafficUpdate {
  return {
    async update(input) {
      await client.send(new UpdateCommand(input as UpdateCommandInput));
    },
  };
}

export async function storeAggregateMeasurement(
  tableName: string,
  measurement: AggregateMeasurement,
  dynamo: TrafficUpdate,
): Promise<StoreResult> {
  try {
    await dynamo.update({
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
    });
    return "stored";
  } catch {
    return "failed";
  }
}
