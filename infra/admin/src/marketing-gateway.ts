import { LambdaClient, InvokeCommand } from "@aws-sdk/client-lambda";
import { safeErrorName } from "./marketing-input";
import type { SmtpPort } from "./marketing-input";

export type MailOutcome = "ok" | "not_configured" | "rate_limited" | "rejected";

export type MailGateway = {
  verify(input: { host: string; port: SmtpPort; username: string; password?: string }): Promise<MailOutcome>;
  sendTest(input: {
    host: string;
    port: SmtpPort;
    username: string;
    fromName: string;
    fromEmail: string;
    to: string;
    actorSub: string;
  }): Promise<MailOutcome>;
  sendCampaignTest?(input: {
    host: string;
    port: SmtpPort;
    username: string;
    fromName: string;
    fromEmail: string;
    to: string;
    actorSub: string;
    subject: string;
    html: string;
    text: string;
  }): Promise<MailOutcome>;
};

export type LambdaInvokeResult = {
  FunctionError?: string;
  Payload?: Uint8Array;
};

export type LambdaInvoke = (payload: Record<string, unknown>) => Promise<LambdaInvokeResult>;

export function mailOutcomeFromPayload(payload: unknown): MailOutcome {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return "rejected";
  const record = payload as Record<string, unknown>;
  if ("password" in record || "message" in record || "response" in record) return "rejected";
  if (record.ok === true && record.error === undefined) return "ok";
  if (
    record.ok === false &&
    (record.error === "not_configured" || record.error === "rate_limited" || record.error === "rejected")
  ) {
    return record.error;
  }
  return "rejected";
}

function decode(payload: Uint8Array | undefined): unknown {
  if (!payload || payload.length === 0) return null;
  try {
    return JSON.parse(Buffer.from(payload).toString("utf8"));
  } catch {
    return null;
  }
}

export function mailGateway(invoke: LambdaInvoke): MailGateway {
  async function dispatch(payload: Record<string, unknown>): Promise<MailOutcome> {
    try {
      const response = await invoke(payload);
      if (response.FunctionError) return "rejected";
      return mailOutcomeFromPayload(decode(response.Payload));
    } catch (error) {
      console.info(JSON.stringify({ component: "marketing-mail-invoke", error: safeErrorName(error) }));
      return "rejected";
    }
  }
  return {
    verify(input) {
      const payload: Record<string, unknown> = {
        action: "verify",
        host: input.host,
        port: input.port,
        username: input.username,
      };
      if (input.password) payload.password = input.password;
      return dispatch(payload);
    },
    sendTest(input) {
      return dispatch({
        action: "send-test",
        host: input.host,
        port: input.port,
        username: input.username,
        fromName: input.fromName,
        fromEmail: input.fromEmail,
        to: input.to,
        actorSub: input.actorSub,
      });
    },
    sendCampaignTest(input) {
      return dispatch({
        action: "send-campaign-test",
        host: input.host,
        port: input.port,
        username: input.username,
        fromName: input.fromName,
        fromEmail: input.fromEmail,
        to: input.to,
        actorSub: input.actorSub,
        subject: input.subject,
        html: input.html,
        text: input.text,
      });
    },
  };
}

export function createLambdaMailGateway(functionName: string): MailGateway {
  const client = new LambdaClient({});
  return mailGateway(async (payload) => {
    const response = await client.send(
      new InvokeCommand({
        FunctionName: functionName,
        InvocationType: "RequestResponse",
        Payload: Buffer.from(JSON.stringify(payload)),
      }),
    );
    return {
      ...(response.FunctionError ? { FunctionError: response.FunctionError } : {}),
      ...(response.Payload ? { Payload: response.Payload } : {}),
    };
  });
}
