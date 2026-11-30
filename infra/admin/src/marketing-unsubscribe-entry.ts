import { publicUnsubscribe, workspaceDeps } from "./marketing-workspace";

type PublicEvent = { pathParameters?: { token?: string } };

export async function handler(event: PublicEvent): Promise<{ statusCode: number; headers: Record<string, string>; body: string }> {
  try {
    return await publicUnsubscribe(event.pathParameters?.token ?? "", workspaceDeps());
  } catch {
    return {
      statusCode: 503,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
      body: "Unsubscribe is unavailable.",
    };
  }
}
