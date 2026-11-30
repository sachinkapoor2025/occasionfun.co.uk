import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, PutCommand } from "@aws-sdk/lib-dynamodb";
import { safeErrorName } from "./marketing-input";

export type CredentialWriter = {
  putPassword(password: string, updatedAt: string, updatedBy: string): Promise<void>;
};

type Put = (input: Record<string, unknown>) => Promise<unknown>;

/**
 * Write-only boundary for the marketing mailbox password.
 * This module has no GetItem, Query, or Scan. The admin role is not granted those actions.
 */
export function credentialWriter(tableName: string, put: Put): CredentialWriter {
  return {
    async putPassword(password, updatedAt, updatedBy) {
      try {
        await put({
          TableName: tableName,
          Item: {
            pk: "CREDENTIAL",
            sk: "CURRENT",
            password,
            updatedAt,
            updatedBy,
          },
        });
      } catch (error) {
        const failure = new Error("credential_write_failed");
        failure.name = safeErrorName(error);
        throw failure;
      }
    },
  };
}

export function createDynamoCredentialWriter(tableName: string): CredentialWriter {
  const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient({}));
  return credentialWriter(tableName, (input) => dynamo.send(new PutCommand(input as never)));
}
