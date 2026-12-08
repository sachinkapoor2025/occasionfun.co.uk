import { writeFileSync } from "node:fs";
import { DEMO, PRODUCTION } from "./deployment-targets.mjs";

function publicValues(current) {
  return Object.entries(current).filter(
    ([key, value]) => key.startsWith("NEXT_PUBLIC_") && typeof value === "string" && value.length > 0,
  );
}

const ADMIN_ENV_KEYS = [
  "NEXT_PUBLIC_COGNITO_REGION",
  "NEXT_PUBLIC_COGNITO_POOL_ID",
  "NEXT_PUBLIC_COGNITO_CLIENT_ID",
  "NEXT_PUBLIC_ADMIN_API_BASE",
];

const ANALYTICS_COLLECT_URL_KEY = "NEXT_PUBLIC_ANALYTICS_COLLECT_URL";
const ANALYTICS_MEASURE_URL_KEY = "NEXT_PUBLIC_ANALYTICS_MEASURE_URL";

function mentionsApi(value, target) {
  return value === target.endpoint || value.includes(target.apiId);
}

function mentionsDemoAdmin(value) {
  return [DEMO.adminApiId, DEMO.adminApiBase, DEMO.cognitoPoolId, DEMO.cognitoClientId].some(
    (marker) => value.includes(marker),
  );
}

function demoAdminEnv(current) {
  return {
    NEXT_PUBLIC_COGNITO_REGION: current.NEXT_PUBLIC_COGNITO_REGION || DEMO.cognitoRegion,
    NEXT_PUBLIC_COGNITO_POOL_ID: current.NEXT_PUBLIC_COGNITO_POOL_ID || DEMO.cognitoPoolId,
    NEXT_PUBLIC_COGNITO_CLIENT_ID: current.NEXT_PUBLIC_COGNITO_CLIENT_ID || DEMO.cognitoClientId,
    NEXT_PUBLIC_ADMIN_API_BASE: current.NEXT_PUBLIC_ADMIN_API_BASE || DEMO.adminApiBase,
  };
}

function passedAdminEnv(current) {
  const admin = {};
  for (const key of ADMIN_ENV_KEYS) {
    if (typeof current[key] === "string" && current[key]) admin[key] = current[key];
  }
  return admin;
}

function refuseApi(branch, label) {
  throw new Error(`Amplify branch "${branch || "(unset)"}" refused the ${label} contact API.`);
}

/**
 * Demo may use only the demo API and falls back to it when the branch
 * variable is empty. main and master may use only the production API and
 * fall back to it when the branch variable is empty. A demo URL on any
 * other branch, or a production URL on demo, is refused.
 */
function assertMeasureUrl(branch, current) {
  const supplied = current[ANALYTICS_MEASURE_URL_KEY];
  const name = typeof branch === "string" ? branch : "";
  if (name !== "demo") {
    if (typeof supplied === "string" && supplied) {
      throw new Error("NEXT_PUBLIC_ANALYTICS_MEASURE_URL must remain unset.");
    }
    return "";
  }
  if (typeof supplied === "string" && supplied && supplied !== DEMO.analyticsMeasureUrl) {
    throw new Error("NEXT_PUBLIC_ANALYTICS_MEASURE_URL must stay the verified CloudFront measurement endpoint.");
  }
  return DEMO.analyticsMeasureUrl;
}

export function resolvePublicEnv(branch, current = {}) {
  const measureUrl = assertMeasureUrl(branch, current);
  const name = typeof branch === "string" ? branch : "";
  const endpoint = current.NEXT_PUBLIC_CONTACT_ENDPOINT ?? "";
  const site = current.NEXT_PUBLIC_SITE_URL ?? "";
  const values = publicValues(current);

  if (name === "demo") {
    if (values.some(([, value]) => mentionsApi(value, PRODUCTION))) {
      refuseApi(name, "production");
    }
    return {
      NEXT_PUBLIC_CONTACT_ENDPOINT: endpoint || DEMO.endpoint,
      NEXT_PUBLIC_SITE_URL: site || DEMO.siteUrl,
      [ANALYTICS_COLLECT_URL_KEY]: DEMO.analyticsCollectUrl,
      [ANALYTICS_MEASURE_URL_KEY]: measureUrl,
      ...demoAdminEnv(current),
    };
  }

  if (values.some(([, value]) => mentionsApi(value, DEMO))) {
    refuseApi(name, "demo");
  }
  if (values.some(([, value]) => mentionsDemoAdmin(value))) {
    throw new Error(`Amplify branch "${name || "(unset)"}" refused the demo administration API.`);
  }

  if (name === "main" || name === "master") {
    const chosen = endpoint || PRODUCTION.endpoint;
    const hostname = URL.canParse(chosen) ? new URL(chosen).hostname : "";
    const productionHost = new URL(PRODUCTION.endpoint).hostname;
    if (chosen !== PRODUCTION.endpoint || hostname !== productionHost) {
      throw new Error(
        `Amplify branch "${name}" refused a contact API that is not the production API.`,
      );
    }
    const collect = current[ANALYTICS_COLLECT_URL_KEY] ?? "";
    if (
      !collect.includes("execute-api.eu-west-2.amazonaws.com") ||
      !collect.endsWith("/analytics/collect")
    ) {
      throw new Error("Production requires its own analytics collect URL.");
    }
    if (collect.includes(DEMO.apiId) || collect.includes("aemswyltyc") || collect.includes(PRODUCTION.apiId)) {
      throw new Error("Production analytics must use the production analytics API.");
    }
    const admin = passedAdminEnv(current);
    if (
      !admin.NEXT_PUBLIC_COGNITO_POOL_ID ||
      !admin.NEXT_PUBLIC_COGNITO_CLIENT_ID ||
      !admin.NEXT_PUBLIC_ADMIN_API_BASE
    ) {
      throw new Error("Production requires its own Cognito pool, client, and admin API.");
    }
    admin.NEXT_PUBLIC_COGNITO_REGION ||= "eu-west-2";
    if (admin.NEXT_PUBLIC_ADMIN_API_BASE.includes(PRODUCTION.apiId)) {
      throw new Error("Production admin API must be separate from the contact API.");
    }
    return {
      NEXT_PUBLIC_CONTACT_ENDPOINT: PRODUCTION.endpoint,
      NEXT_PUBLIC_SITE_URL: site || PRODUCTION.siteUrl,
      [ANALYTICS_COLLECT_URL_KEY]: collect,
      ...admin,
    };
  }

  return {
    NEXT_PUBLIC_CONTACT_ENDPOINT: endpoint,
    NEXT_PUBLIC_SITE_URL: site,
    ...passedAdminEnv(current),
  };
}

export function renderPublicEnv(branch, env) {
  const resolved = resolvePublicEnv(branch, env);
  const lines = [];
  const managed = new Set([
    "NEXT_PUBLIC_CONTACT_ENDPOINT",
    "NEXT_PUBLIC_SITE_URL",
    ANALYTICS_COLLECT_URL_KEY,
    ANALYTICS_MEASURE_URL_KEY,
    ...ADMIN_ENV_KEYS,
  ]);
  for (const [key, value] of Object.entries(env)) {
    if (!key.startsWith("NEXT_PUBLIC_") || !value) continue;
    if (managed.has(key)) continue;
    lines.push(`${key}=${value}`);
  }
  if (resolved.NEXT_PUBLIC_CONTACT_ENDPOINT) {
    lines.push(`NEXT_PUBLIC_CONTACT_ENDPOINT=${resolved.NEXT_PUBLIC_CONTACT_ENDPOINT}`);
  }
  if (resolved.NEXT_PUBLIC_SITE_URL) {
    lines.push(`NEXT_PUBLIC_SITE_URL=${resolved.NEXT_PUBLIC_SITE_URL}`);
  }
  if (resolved[ANALYTICS_COLLECT_URL_KEY]) {
    lines.push(`${ANALYTICS_COLLECT_URL_KEY}=${resolved[ANALYTICS_COLLECT_URL_KEY]}`);
  }
  if (resolved[ANALYTICS_MEASURE_URL_KEY]) {
    lines.push(`${ANALYTICS_MEASURE_URL_KEY}=${resolved[ANALYTICS_MEASURE_URL_KEY]}`);
  }
  for (const key of ADMIN_ENV_KEYS) {
    if (resolved[key]) lines.push(`${key}=${resolved[key]}`);
  }
  return `${lines.join("\n")}\n`;
}

const invokedDirectly = process.argv[1]?.endsWith("amplify-public-env.mjs");
if (invokedDirectly) {
  try {
    writeFileSync(".env.production", renderPublicEnv(process.env.AWS_BRANCH ?? "", process.env));
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Amplify public environment is invalid.");
    process.exit(1);
  }
}
