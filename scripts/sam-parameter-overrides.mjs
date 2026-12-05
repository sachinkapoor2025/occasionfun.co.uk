import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseFlatYaml } from "./assert-deploy-config.mjs";

/**
 * Quote one parameter value for SAM CLI 1.169.0 shorthand overrides.
 * Each override is one argument, Key="value". SAM strips the wrapping quotes
 * and unescapes \", \' and escaped spaces. A comma stays inside the quotes.
 * @param {string} value
 */
export function quoteSamParameterValue(value) {
  const text = String(value);
  if (/[\r\n]/.test(text)) {
    throw new Error("A parameter value contains a newline and cannot be passed to SAM.");
  }
  if (/(?:^|[^\\])(?:\\{2})*\\$/.test(text)) {
    throw new Error("A parameter value ends with a lone backslash and cannot be passed to SAM.");
  }
  return `"${text.replace(/"/g, '\\"')}"`;
}

/**
 * @param {Record<string, string>} parameters
 * @returns {string[]}
 */
export function samParameterOverrides(parameters) {
  return Object.entries(parameters).map(([key, value]) => {
    if (!/^[A-Za-z0-9]+$/.test(key)) {
      throw new Error("A parameter name cannot be passed to SAM.");
    }
    return `${key}=${quoteSamParameterValue(value)}`;
  });
}

function fileArgument(argv) {
  const index = argv.indexOf("--file");
  if (index === -1 || !argv[index + 1]) {
    throw new Error("Parameter file is required.");
  }
  return argv[index + 1];
}

function invokedAsCli() {
  const entry = process.argv[1];
  if (!entry) return false;
  return import.meta.url === pathToFileURL(path.resolve(entry)).href;
}

if (invokedAsCli()) {
  const lines = samParameterOverrides(parseFlatYaml(readFileSync(fileArgument(process.argv), "utf8")));
  if (lines.length === 0) {
    throw new Error("Parameter file has no overrides.");
  }
  process.stdout.write(`${lines.join("\n")}\n`);
}
