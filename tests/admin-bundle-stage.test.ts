import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, mkdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { stageAdminBundle } from "../scripts/stage-admin-bundle.mjs";

const HANDLER = "exports.authorizer = exports.api = function () {};\n";
const MAIL = "exports.handler = function () {};\n";
const CONTACT = "exports.handler = exports.retryHandler = function () {};\n";
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function fixture() {
  const root = mkdtempSync(path.join(tmpdir(), "occasionfun-admin-bundle-"));
  roots.push(root);
  const sourceDirectory = path.join(root, "admin-dist");
  const targetDirectory = path.join(root, "contact", "admin-dist");
  const contactDirectory = path.join(root, "contact", "dist");
  mkdirSync(sourceDirectory, { recursive: true });
  mkdirSync(contactDirectory, { recursive: true });
  writeFileSync(path.join(contactDirectory, "handler.js"), CONTACT);
  writeFileSync(path.join(contactDirectory, "kept.js"), "exports.kept = true;\n");
  return {
    sourceDirectory,
    targetDirectory,
    contactDirectory,
    contactBefore: {
      handler: readFileSync(path.join(contactDirectory, "handler.js"), "utf8"),
      kept: readFileSync(path.join(contactDirectory, "kept.js"), "utf8"),
      mtimeMs: statSync(path.join(contactDirectory, "handler.js")).mtimeMs,
    },
  };
}

function expectContactUnchanged(contactDirectory: string, before: { handler: string; kept: string; mtimeMs: number }) {
  expect(readFileSync(path.join(contactDirectory, "handler.js"), "utf8")).toBe(before.handler);
  expect(readFileSync(path.join(contactDirectory, "kept.js"), "utf8")).toBe(before.kept);
  expect(statSync(path.join(contactDirectory, "handler.js")).mtimeMs).toBe(before.mtimeMs);
}

describe("admin bundle staging", () => {
  it("copies the admin handler and marketing mail bundle without replacing the contact bundle", () => {
    const { sourceDirectory, targetDirectory, contactDirectory, contactBefore } = fixture();
    writeFileSync(path.join(sourceDirectory, "handler.js"), HANDLER);
    writeFileSync(path.join(sourceDirectory, "mail.js"), MAIL);
    writeFileSync(path.join(sourceDirectory, "send.js"), MAIL);
    writeFileSync(path.join(sourceDirectory, "schedule.js"), MAIL);
    writeFileSync(path.join(sourceDirectory, "unsubscribe.js"), MAIL);
    writeFileSync(path.join(sourceDirectory, "handler.js.map"), "source map\n");

    const destination = stageAdminBundle({
      source: path.join(sourceDirectory, "handler.js"),
      targetDirectory,
      contactDirectory,
    });

    expect(destination).toBe(path.join(targetDirectory, "handler.js"));
    expect(readdirSync(targetDirectory).sort()).toEqual(["handler.js", "mail.js", "schedule.js", "send.js", "unsubscribe.js"]);
    expect(readFileSync(path.join(targetDirectory, "handler.js"), "utf8")).toContain("exports.authorizer");
    expect(readFileSync(path.join(targetDirectory, "handler.js"), "utf8")).toContain("exports.api");
    expect(readFileSync(path.join(targetDirectory, "mail.js"), "utf8")).toContain("exports.handler");
    expectContactUnchanged(contactDirectory, contactBefore);
    expect(() =>
      stageAdminBundle({
        source: path.join(sourceDirectory, "handler.js"),
        targetDirectory: contactDirectory,
        contactDirectory,
      }),
    ).toThrow(/must not overlap/);
    expectContactUnchanged(contactDirectory, contactBefore);
  });

  it("fails clearly when the admin handler bundle is missing and leaves the contact bundle unchanged", () => {
    const { sourceDirectory, targetDirectory, contactDirectory, contactBefore } = fixture();
    writeFileSync(path.join(sourceDirectory, "mail.js"), MAIL);
    mkdirSync(targetDirectory, { recursive: true });
    writeFileSync(path.join(targetDirectory, "previous.js"), "previous\n");

    expect(() =>
      stageAdminBundle({
        source: path.join(sourceDirectory, "handler.js"),
        targetDirectory,
        contactDirectory,
      }),
    ).toThrow(/admin handler bundle is missing/);
    expect(readFileSync(path.join(targetDirectory, "previous.js"), "utf8")).toBe("previous\n");
    expectContactUnchanged(contactDirectory, contactBefore);
  });

  it("fails clearly when the marketing mail bundle is missing and leaves the contact bundle unchanged", () => {
    const { sourceDirectory, targetDirectory, contactDirectory, contactBefore } = fixture();
    writeFileSync(path.join(sourceDirectory, "handler.js"), HANDLER);
    mkdirSync(targetDirectory, { recursive: true });
    writeFileSync(path.join(targetDirectory, "previous.js"), "previous\n");

    expect(() =>
      stageAdminBundle({
        source: path.join(sourceDirectory, "handler.js"),
        targetDirectory,
        contactDirectory,
      }),
    ).toThrow(/marketing mail bundle is missing/);
    expect(readFileSync(path.join(targetDirectory, "previous.js"), "utf8")).toBe("previous\n");
    expectContactUnchanged(contactDirectory, contactBefore);
  });
});
