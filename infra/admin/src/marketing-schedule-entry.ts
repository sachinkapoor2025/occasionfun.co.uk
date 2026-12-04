import { SQSClient, SendMessageCommand } from "@aws-sdk/client-sqs";
import { createDynamoCatalog } from "./marketing-catalog-dynamo";
import { enqueueDue } from "./marketing-engine";

export async function handler(): Promise<{ started: string[] }> {
  const directory = process.env.MARKETING_DIRECTORY_TABLE_NAME?.trim();
  const campaigns = process.env.MARKETING_CAMPAIGN_TABLE_NAME?.trim();
  const queueUrl = process.env.MARKETING_SEND_QUEUE_URL?.trim();
  const publicBaseUrl = process.env.MARKETING_PUBLIC_BASE_URL?.trim() ?? "";
  if (!directory || !campaigns || !queueUrl || !publicBaseUrl.startsWith("https://")) return { started: [] };
  const catalog = createDynamoCatalog(directory, campaigns);
  const sqs = new SQSClient({});
  const started = await enqueueDue(
    catalog,
    { now: new Date(), newId: () => crypto.randomUUID() },
    {
      async send(message) {
        await sqs.send(
          new SendMessageCommand({
            QueueUrl: queueUrl,
            MessageBody: JSON.stringify(message),
          }),
        );
      },
    },
    publicBaseUrl,
  );
  return { started };
}
