import { copyFileSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Copy the admin and marketing Lambda bundles into the contact template directory.
 * The functions use CodeUri admin-dist/. Only the compiled entry files are copied.
 * The contact bundle in infra/contact-api/dist is not read or replaced.
 */
const ENTRY_FILES = ["mail.js", "send.js", "schedule.js", "unsubscribe.js"];

export function stageAdminBundle({
  source = path.join(root, "infra/admin/dist/handler.js"),
  mailSource = path.join(path.dirname(source), "mail.js"),
  targetDirectory = path.join(root, "infra/contact-api/admin-dist"),
  contactDirectory = path.join(root, "infra/contact-api/dist"),
} = {}) {
  const target = path.resolve(targetDirectory);
  const contact = path.resolve(contactDirectory);
  if (target === contact || target.startsWith(`${contact}${path.sep}`) || contact.startsWith(`${target}${path.sep}`)) {
    throw new Error("The admin bundle directory must not overlap the contact dist directory.");
  }
  if (!statSync(source, { throwIfNoEntry: false })?.isFile()) {
    throw new Error("The admin handler bundle is missing. Build infra/admin first.");
  }
  if (!statSync(mailSource, { throwIfNoEntry: false })?.isFile()) {
    throw new Error("The marketing mail bundle is missing. Build infra/admin first.");
  }
  const entrySources = ENTRY_FILES.map((name) => ({
    name,
    source: name === "mail.js" ? mailSource : path.join(path.dirname(source), name),
  }));
  for (const entry of entrySources) {
    if (!statSync(entry.source, { throwIfNoEntry: false })?.isFile()) {
      throw new Error(`The marketing ${entry.name} bundle is missing. Build infra/admin first.`);
    }
  }
  const contactHandler = path.join(contact, "handler.js");
  const contactBefore = statSync(contactHandler, { throwIfNoEntry: false });
  rmSync(target, { recursive: true, force: true });
  mkdirSync(target, { recursive: true });
  const destination = path.join(target, "handler.js");
  copyFileSync(source, destination);
  for (const entry of entrySources) copyFileSync(entry.source, path.join(target, entry.name));
  const staged = readFileSync(destination);
  if (staged.length === 0) throw new Error("The staged admin handler bundle is empty.");
  for (const entry of entrySources) {
    if (readFileSync(path.join(target, entry.name)).length === 0) {
      throw new Error(`The staged marketing ${entry.name} bundle is empty.`);
    }
  }
  const contactAfter = statSync(contactHandler, { throwIfNoEntry: false });
  if (Boolean(contactBefore) !== Boolean(contactAfter)) {
    throw new Error("Staging the admin bundle changed the contact dist directory.");
  }
  if (contactBefore && contactAfter && contactBefore.mtimeMs !== contactAfter.mtimeMs) {
    throw new Error("Staging the admin bundle changed the contact bundle.");
  }
  return destination;
}

const invokedDirectly = process.argv[1]?.endsWith("stage-admin-bundle.mjs");
if (invokedDirectly) {
  console.log(stageAdminBundle());
}
