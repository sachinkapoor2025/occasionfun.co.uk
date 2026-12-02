import { readFileSync } from "node:fs";

/** Strings the esbuild bundle must keep from the approved event contract. */
export const INGEST_CONTRACT_MARKERS = [
  "engagement",
  "interaction",
  "activeMs",
  "contact_click",
  "service_cta",
  "contact_form_opened",
  "contact_form_started",
  "contact_form_submitted",
  "contact_form_invalid",
  "chatbot_opened",
  "chatbot_started",
  "chatbot_message",
  "chatbot_contact_requested",
  "chatbot_completed",
  "invalid_event",
  "forbidden_field",
];

export function assertIngestBundle(source, label = "Analytics ingest bundle") {
  if (typeof source !== "string" || source.trim() === "") {
    throw new Error(`${label} is empty.`);
  }
  const missing = INGEST_CONTRACT_MARKERS.filter((marker) => !source.includes(marker));
  if (missing.length > 0) {
    throw new Error(`${label} is missing the event contract: ${missing.join(", ")}.`);
  }
}

function readOption(argv, name) {
  const index = argv.indexOf(name);
  if (index === -1) return "";
  const value = argv[index + 1] ?? "";
  if (!value || value.startsWith("--")) throw new Error(`Pass a path after ${name}.`);
  return value;
}

const invokedDirectly = process.argv[1]?.endsWith("assert-analytics-ingest-bundle.mjs");
if (invokedDirectly) {
  try {
    const bundlePath = readOption(process.argv, "--bundle");
    if (!bundlePath) throw new Error("Pass --bundle with the packaged handler.js path.");
    assertIngestBundle(readFileSync(bundlePath, "utf8"), bundlePath);
    console.log("Analytics ingest bundle contract passed.");
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Analytics ingest bundle check failed.");
    process.exit(1);
  }
}
