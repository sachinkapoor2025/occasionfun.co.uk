import { createDynamoCatalog } from "./marketing-catalog-dynamo";
import { processDelivery, type SendMessage } from "./marketing-engine";
import { createSmtpMailer } from "./marketing-mail";
import { readSharedSmtpSettings } from "./smtp-secret";

type Record = { messageId?: string; body?: string };

function configuredLimit(): number {
  const parsed = Number(process.env.MARKETING_SMTP_MAX_PER_MINUTE ?? "30");
  return Number.isInteger(parsed) && parsed > 0 && parsed <= 600 ? parsed : 30;
}

export async function handler(event: { Records?: Record[] }): Promise<{ batchItemFailures: { itemIdentifier: string }[] }> {
  const directory = process.env.MARKETING_DIRECTORY_TABLE_NAME?.trim();
  const campaigns = process.env.MARKETING_CAMPAIGN_TABLE_NAME?.trim();
  const publicBaseUrl = process.env.MARKETING_PUBLIC_BASE_URL?.trim() ?? "";
  if (!directory || !campaigns || !process.env.SMTP_SECRET_ARN?.trim() || !publicBaseUrl.startsWith("https://")) {
    return { batchItemFailures: (event.Records ?? []).map((record) => ({ itemIdentifier: record.messageId ?? "" })) };
  }
  const catalog = createDynamoCatalog(directory, campaigns);
  const mail = createSmtpMailer();
  const failures: { itemIdentifier: string }[] = [];
  for (const record of event.Records ?? []) {
    let message: SendMessage;
    try {
      message = JSON.parse(record.body ?? "") as SendMessage;
    } catch {
      continue;
    }
    if (!message.campaignId || !message.email || !message.idempotencyKey) continue;
    const result = await processDelivery(
      catalog,
      message,
      { now: new Date(), newId: () => crypto.randomUUID() },
      {
        async send(outbound) {
          const transport = await readSharedSmtpSettings();
          if (!transport) throw Object.assign(new Error("not_configured"), { code: "ECONNECTION" });
          await mail.send(transport, {
            from: outbound.from,
            to: outbound.to,
            subject: outbound.subject,
            text: outbound.text,
            html: outbound.html,
          });
        },
      },
      { publicBaseUrl, limitPerMinute: configuredLimit(), claimToken: crypto.randomUUID() },
    );
    if (result === "retry" && record.messageId) failures.push({ itemIdentifier: record.messageId });
  }
  return { batchItemFailures: failures };
}
