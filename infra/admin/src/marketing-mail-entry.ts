import { handleMarketingMail, productionMailDeps } from "./marketing-mail-handler";

export async function handler(event: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
  const deps = productionMailDeps();
  if (!deps) return { ok: false, error: "rejected" };
  return handleMarketingMail(event, deps);
}
