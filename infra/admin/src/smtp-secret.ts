import { GetSecretValueCommand, SecretsManagerClient } from "@aws-sdk/client-secrets-manager";
import type { SmtpSettings } from "./marketing-mail";

/**
 * Contact, chatbot, and marketing all read the same secret.
 * The JSON object uses hostname, port, username, and password.
 * Port 465 is the only value the contact sender accepts.
 */
export function parseSharedSmtpSecret(raw: string): SmtpSettings | null {
  let parsed: { hostname?: unknown; port?: unknown; username?: unknown; password?: unknown };
  try {
    parsed = JSON.parse(raw) as typeof parsed;
  } catch {
    return null;
  }
  const port = typeof parsed.port === "number" ? parsed.port : Number(parsed.port);
  if (
    typeof parsed.hostname !== "string" ||
    parsed.hostname.length === 0 ||
    port !== 465 ||
    typeof parsed.username !== "string" ||
    parsed.username.length === 0 ||
    typeof parsed.password !== "string" ||
    parsed.password.length === 0
  ) {
    return null;
  }
  return {
    host: parsed.hostname,
    port: 465,
    username: parsed.username,
    password: parsed.password,
  };
}

export async function readSharedSmtpSettings(
  secrets: Pick<SecretsManagerClient, "send"> = new SecretsManagerClient({}),
): Promise<SmtpSettings | null> {
  const arn = process.env.SMTP_SECRET_ARN?.trim();
  if (!arn) return null;
  try {
    const result = await secrets.send(new GetSecretValueCommand({ SecretId: arn }));
    if (!result.SecretString) return null;
    return parseSharedSmtpSecret(result.SecretString);
  } catch (error) {
    const name = error instanceof Error ? error.name : "Error";
    console.info(JSON.stringify({ component: "smtp-secret", error: name }));
    return null;
  }
}
