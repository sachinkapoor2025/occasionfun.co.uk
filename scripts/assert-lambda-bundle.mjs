import { builtinModules } from "node:module";
import fs from "node:fs";
import path from "node:path";

const builtins = new Set(builtinModules.flatMap((name) => [name, `node:${name}`]));
const specifierPatterns = [
  /require(?:\.resolve)?\(\s*["']([^"']+)["']\s*\)/g,
  /import\(\s*["']([^"']+)["']\s*\)/g,
  /import\(\s*`([^`$]+)`\s*\)/g,
];

function allowed(specifier) {
  if (builtins.has(specifier)) return true;
  return specifier.startsWith("@aws-sdk/");
}

function specifiers(source) {
  return specifierPatterns.flatMap((pattern) => [...source.matchAll(pattern)].map((match) => match[1]));
}

const files = process.argv.slice(2);
if (files.length === 0) {
  console.error("Pass at least one Lambda bundle.");
  process.exit(1);
}

let failed = false;
for (const file of files) {
  if (!fs.existsSync(file)) {
    console.error(`Lambda bundle is missing: ${file}`);
    failed = true;
    continue;
  }
  const source = fs.readFileSync(file, "utf8");
  const unresolved = [];
  for (const specifier of new Set(specifiers(source))) {
    if (specifier.startsWith("./") || specifier.startsWith("../")) {
      if (!fs.existsSync(path.resolve(path.dirname(file), specifier))) unresolved.push(specifier);
      continue;
    }
    if (!allowed(specifier)) unresolved.push(specifier);
  }
  if (unresolved.length > 0) {
    console.error(`${path.normalize(file)} still requires ${unresolved.join(", ")}.`);
    failed = true;
  }
}

if (failed) process.exit(1);
console.log(`Lambda bundles keep only Node built-ins and @aws-sdk imports: ${files.length}.`);
