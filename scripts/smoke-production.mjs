import { PRODUCTION } from "./deployment-targets.mjs";
import { assertNoSecrets } from "./smoke-demo.mjs";

const CONTACT = "https://k20xd6a2pd.execute-api.eu-west-2.amazonaws.com";
const SITE = PRODUCTION.siteUrl;
const DEMO_API_IDS = ["0yjlr5feea", "aemswyltyc", "0e6zpkvbkj", "ccye2r23v3"];
/** Fails the public-token format, so the handler returns before any contact lookup. */
export const UNUSED_UNSUBSCRIBE_TOKEN = "not-a-real-unsubscribe-token";

function payloadOf(body) {
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

function wroteLiveData(payload) {
  return Boolean(
    payload &&
      (payload.saved === true ||
        payload.ok === true ||
        payload.notification === "sent" ||
        payload.token ||
        payload.code === "accepted"),
  );
}

export function assertWebsite(status) {
  if (status !== 200) throw new Error(`Production site returned HTTP ${status}.`);
}

export function assertContactRejected(status, body) {
  const payload = payloadOf(body);
  if (wroteLiveData(payload)) {
    throw new Error("Production contact accepted a lead. Smoke tests must not save one.");
  }
  if (status !== 400 || !payload || payload.ok !== false || payload.saved !== false || payload.notification !== "none") {
    throw new Error(`Production contact returned HTTP ${status}. A lead was not sent.`);
  }
}

export function assertChatStartRejected(status, body) {
  const payload = payloadOf(body);
  if (status === 201 || payload?.token) {
    throw new Error("Production chat start created a conversation.");
  }
  if (status !== 400 || !payload || payload.ok !== false || payload.error !== "invalid_visitor") {
    throw new Error(`Production chat start returned HTTP ${status}.`);
  }
}

export function assertChatEnquiryRefused(status, body) {
  const payload = payloadOf(body);
  if (wroteLiveData(payload)) {
    throw new Error("Production chat enquiry was accepted. Smoke tests must not save a lead or send mail.");
  }
  if (status !== 404 || !payload || payload.ok !== false || payload.error !== "not_found") {
    throw new Error(`Production chat enquiry returned HTTP ${status}.`);
  }
}

export function assertUnauthenticated(status, label) {
  if (status === 404) throw new Error(`${label} is missing.`);
  if (status !== 401) {
    throw new Error(`${label} returned HTTP ${status}. An unauthenticated request must receive HTTP 401.`);
  }
}

export function assertNonAdminForbidden(status) {
  if (status !== 403) {
    throw new Error(`Authenticated non-admin request returned HTTP ${status}.`);
  }
}

export function assertCollectRejected(status, body) {
  const payload = payloadOf(body);
  if (wroteLiveData(payload) || status === 202) {
    throw new Error("Production analytics accepted a page view.");
  }
  if (status !== 400 || !payload || payload.code !== "rejected" || payload.reason !== "invalid_body") {
    throw new Error(`Production analytics returned HTTP ${status}.`);
  }
}

export function assertMeasurementDisabled(status, body) {
  const payload = payloadOf(body);
  if (status === 202 || payload?.code === "accepted") {
    throw new Error("Country measurement accepted a record. It must stay disabled.");
  }
  const readableBody = typeof body === "string" ? body.trim() : "";
  if (status !== 204 || (readableBody !== "" && payload?.code !== "disabled")) {
    throw new Error(`Country measurement returned HTTP ${status}. It must stay disabled.`);
  }
}

export function assertMarketingRejected(status) {
  assertUnauthenticated(status, "Production marketing route");
}

export function assertUnsubscribeRejected(status, body) {
  if (status === 200) throw new Error("Unsubscribe check changed a subscription.");
  if (status !== 404 || !String(body).includes("not valid")) {
    throw new Error(`Unsubscribe route returned HTTP ${status}.`);
  }
}

function requireProductionUrl(value, label) {
  if (!value.startsWith("https://") || !value.includes("execute-api.eu-west-2.amazonaws.com")) {
    throw new Error(`${label} is missing.`);
  }
  if (DEMO_API_IDS.some((id) => value.includes(id))) {
    throw new Error(`Production smoke refused a demo API in ${label}.`);
  }
}

async function readText(response) {
  return response.text();
}

const CREDENTIAL_ENV = [
  "AWS_ACCESS_KEY_ID",
  "AWS_SECRET_ACCESS_KEY",
  "AWS_SESSION_TOKEN",
  "AWS_SECURITY_TOKEN",
  "AWS_PROFILE",
  "AWS_SHARED_CREDENTIALS_FILE",
  "GITHUB_TOKEN",
  "GH_TOKEN",
];

export function assertSmokeHasNoCredentials(env) {
  const present = CREDENTIAL_ENV.filter((name) => typeof env[name] === "string" && env[name].length > 0);
  if (present.length > 0) {
    throw new Error(`Production smoke received credentials: ${present.join(", ")}.`);
  }
}

export async function runProductionSmoke({ fetchImpl = fetch, env = process.env } = {}) {
  assertSmokeHasNoCredentials(env);
  if (env.NEXT_PUBLIC_ANALYTICS_MEASURE_URL || env.ANALYTICS_MEASURE_URL) {
    throw new Error("Production smoke must not be given a country measurement URL.");
  }
  const admin = env.ADMIN_API_BASE ?? "";
  const collect = env.ANALYTICS_COLLECT_URL ?? "";
  const marketingPublic = (env.MARKETING_PUBLIC_API_BASE ?? "").replace(/\/$/, "");
  requireProductionUrl(admin, "Production admin API base");
  requireProductionUrl(collect, "Production analytics collect URL");
  requireProductionUrl(marketingPublic, "Production marketing public API");
  if (!collect.endsWith("/analytics/collect")) {
    throw new Error("Production analytics collect URL is not the collect route.");
  }

  const website = await fetchImpl(SITE, { redirect: "follow" });
  const websiteBody = await readText(website);
  assertWebsite(website.status);
  assertNoSecrets("Production website", websiteBody);

  const contact = await fetchImpl(PRODUCTION.endpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  const contactBody = await readText(contact);
  assertContactRejected(contact.status, contactBody);
  assertNoSecrets("Production contact", contactBody);

  const chatStart = await fetchImpl(`${CONTACT}/chat/start`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  const chatStartBody = await readText(chatStart);
  assertChatStartRejected(chatStart.status, chatStartBody);
  assertNoSecrets("Production chat start", chatStartBody);

  const chatEnquiry = await fetchImpl(`${CONTACT}/chat/complete`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  const chatEnquiryBody = await readText(chatEnquiry);
  assertChatEnquiryRefused(chatEnquiry.status, chatEnquiryBody);
  assertNoSecrets("Production chat enquiry", chatEnquiryBody);

  const adminBase = admin.replace(/\/$/, "");
  const adminRoutes = ["/health", "/marketing/settings", "/marketing/workspace"];
  const adminStatuses = [];
  for (const path of adminRoutes) {
    const response = await fetchImpl(`${adminBase}${path}`, { redirect: "manual" });
    const body = await readText(response);
    assertUnauthenticated(response.status, `Production admin route ${path}`);
    assertNoSecrets(`Production admin route ${path}`, body);
    adminStatuses.push(response.status);
  }

  const analytics = await fetchImpl(collect, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{",
  });
  const analyticsBody = await readText(analytics);
  assertCollectRejected(analytics.status, analyticsBody);
  assertNoSecrets("Production analytics", analyticsBody);

  const measure = await fetchImpl(collect.replace(/\/analytics\/collect$/, "/analytics/measure"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  const measureBody = await readText(measure);
  assertMeasurementDisabled(measure.status, measureBody);
  assertNoSecrets("Production measurement", measureBody);

  const unsubscribe = await fetchImpl(`${marketingPublic}/u/${UNUSED_UNSUBSCRIBE_TOKEN}`, {
    redirect: "manual",
  });
  const unsubscribeBody = await readText(unsubscribe);
  assertUnsubscribeRejected(unsubscribe.status, unsubscribeBody);
  assertNoSecrets("Production unsubscribe", unsubscribeBody);

  let authenticatedNonAdmin = "manual";
  if (env.PRODUCTION_NON_ADMIN_BEARER) {
    const response = await fetchImpl(`${adminBase}/marketing/workspace`, {
      redirect: "manual",
      headers: { authorization: `Bearer ${env.PRODUCTION_NON_ADMIN_BEARER}` },
    });
    await readText(response);
    assertNonAdminForbidden(response.status);
    authenticatedNonAdmin = response.status;
  }

  return {
    websiteStatus: website.status,
    contactStatus: contact.status,
    chatStartStatus: chatStart.status,
    chatEnquiryStatus: chatEnquiry.status,
    adminStatuses,
    collectStatus: analytics.status,
    measureStatus: measure.status,
    unsubscribeStatus: unsubscribe.status,
    authenticatedNonAdmin,
    credentialMarkers: "absent",
  };
}

const invokedDirectly = process.argv[1]?.endsWith("smoke-production.mjs");
if (invokedDirectly) {
  runProductionSmoke()
    .then((summary) => {
      console.log(JSON.stringify(summary));
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : "Production smoke test failed.");
      process.exit(1);
    });
}
