import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import type { RateRecord, RateStore, RateWrite } from "./marketing-rate";

function recordFrom(item: Record<string, unknown> | undefined): RateRecord | null {
  if (!item || !Array.isArray(item.stamps) || typeof item.version !== "number") return null;
  const stamps = item.stamps.filter((stamp): stamp is number => typeof stamp === "number");
  if (stamps.length !== item.stamps.length) return null;
  return { stamps, version: item.version };
}

export function dynamoRateStore(
  tableName: string,
  dynamo: {
    get(input: Record<string, unknown>): Promise<{ Item?: Record<string, unknown> }>;
    transact(input: Record<string, unknown>): Promise<unknown>;
  },
): RateStore {
  return {
    async get(key) {
      const result = await dynamo.get({ TableName: tableName, Key: { pk: key, sk: "CURRENT" } });
      return recordFrom(result.Item);
    },
    async commit(writes: readonly RateWrite[]) {
      await dynamo.transact({
        TransactItems: writes.map((write) => ({
          Put: {
            TableName: tableName,
            Item: {
              pk: write.key,
              sk: "CURRENT",
              stamps: write.stamps,
              version: (write.expectedVersion ?? 0) + 1,
              expiresAt: write.expiresAt,
            },
            ConditionExpression:
              write.expectedVersion === null ? "attribute_not_exists(pk)" : "version = :expected",
            ...(write.expectedVersion === null
              ? {}
              : { ExpressionAttributeValues: { ":expected": write.expectedVersion } }),
          },
        })),
      });
    },
  };
}

export function createDynamoRateStore(tableName: string): RateStore {
  const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient({}));
  return dynamoRateStore(tableName, {
    get: (input) => dynamo.send(new GetCommand(input as never)),
    transact: (input) => dynamo.send(new TransactWriteCommand(input as never)),
  });
}
