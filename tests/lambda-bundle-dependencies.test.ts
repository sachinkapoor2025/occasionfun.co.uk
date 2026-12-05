import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { contactBundles, contactNodePaths } from "../infra/contact-api/build.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const requireFromContact = createRequire(path.join(root, "infra/contact-api/package.json"));
type ContactEsbuild = {
  build: (options: {
    absWorkingDir: string;
    entryPoints: string[];
    bundle: boolean;
    platform: "node";
    format: "cjs";
    outfile: string;
    write?: boolean;
    logLevel?: "silent";
    nodePaths?: string[];
  }) => Promise<unknown>;
};
const esbuild = requireFromContact("esbuild") as ContactEsbuild;

const contactOutputs = contactBundles.map(([, outfile]) => path.join(root, "infra/contact-api", outfile));
const adminOutputs = ["handler.js", "mail.js", "send.js", "schedule.js", "unsubscribe.js"].map((file) =>
  path.join(root, "infra/admin/dist", file),
);
const analyticsOutputs = ["handler.js", "measure.js", "report.js", "activity.js"].map((file) =>
  path.join(root, "infra/analytics/dist", file),
);

function scan(files: string[]) {
  return spawnSync(process.execPath, [path.join(root, "scripts/assert-lambda-bundle.mjs"), ...files], {
    cwd: root,
    encoding: "utf8",
  });
}

describe("Lambda runtime dependencies", () => {
  it("resolves zod from the contact API install and bundles it", async () => {
    const buildSource = readFileSync(path.join(root, "infra/contact-api/build.mjs"), "utf8");
    const packageJson = readFileSync(path.join(root, "infra/contact-api/package.json"), "utf8");
    expect(packageJson).toContain('"zod"');
    expect(packageJson).toContain('"build": "node build.mjs"');
    expect(buildSource).toContain("nodePaths: contactNodePaths()");
    expect(buildSource).not.toContain("external: [\"zod\"]");
    expect(buildSource).toContain('external: ["@aws-sdk/*"]');

    const directory = mkdtempSync(path.join(tmpdir(), "of-zod-"));
    const entry = path.join(directory, "entry.ts");
    const outfile = path.join(directory, "handler.js");
    writeFileSync(entry, 'import { z } from "zod";\nexport const schema = z.string();\n');
    const missing = await esbuild.build({
      absWorkingDir: directory,
      entryPoints: [entry],
      bundle: true,
      platform: "node",
      format: "cjs",
      outfile: path.join(directory, "missing.js"),
      write: false,
      logLevel: "silent",
    }).then(
      () => "resolved",
      (error: Error) => error.message,
    );
    expect(missing).toMatch(/Could not resolve "zod"/);

    await esbuild.build({
      absWorkingDir: directory,
      entryPoints: [entry],
      bundle: true,
      platform: "node",
      format: "cjs",
      outfile,
      nodePaths: contactNodePaths(),
      logLevel: "silent",
    });
    const bundled = readFileSync(outfile, "utf8");
    expect(bundled).not.toContain('require("zod")');
    expect(bundled).not.toContain("require('zod')");
    rmSync(directory, { recursive: true, force: true });
  });

  it("rejects a bundle that left zod or another package external", () => {
    const directory = mkdtempSync(path.join(tmpdir(), "of-bundle-"));
    const missingZod = path.join(directory, "zod.js");
    const allowed = path.join(directory, "aws.js");
    const dynamicImport = path.join(directory, "dynamic.js");
    const templateImport = path.join(directory, "template.js");
    const resolved = path.join(directory, "resolved.js");
    const relative = path.join(directory, "relative.js");
    const computed = path.join(directory, "computed.js");
    writeFileSync(missingZod, 'const zod = require("zod");\n');
    writeFileSync(dynamicImport, 'const zod = import("zod");\n');
    writeFileSync(templateImport, "const zod = import(`zod`);\n");
    writeFileSync(resolved, 'const zod = require.resolve("zod");\n');
    writeFileSync(relative, 'const helper = require("./missing-helper.js");\n');
    writeFileSync(computed, "const helper = require(name);\n");
    writeFileSync(allowed, 'const dynamo = require("@aws-sdk/client-dynamodb");\nconst crypto = require("node:crypto");\n');
    expect(scan([missingZod]).status).toBe(1);
    expect(scan([dynamicImport]).status).toBe(1);
    expect(scan([templateImport]).status).toBe(1);
    expect(scan([resolved]).status).toBe(1);
    expect(scan([relative]).status).toBe(1);
    expect(scan([computed]).status).toBe(0);
    expect(scan([allowed]).status).toBe(0);
    expect(scan([path.join(directory, "absent.js")]).status).toBe(1);
    rmSync(directory, { recursive: true, force: true });
  });

  it("builds the contact, admin, analytics, and marketing bundles without external packages", () => {
    for (const prefix of ["infra/contact-api", "infra/admin", "infra/analytics"]) {
      const result = spawnSync("npm", ["run", "build", "--prefix", prefix], {
        cwd: root,
        encoding: "utf8",
        shell: true,
      });
      expect(result.status, result.stderr || result.stdout).toBe(0);
    }
    const result = scan([...contactOutputs, ...adminOutputs, ...analyticsOutputs]);
    expect(result.status, result.stderr || result.stdout).toBe(0);
    const contactBundle = readFileSync(contactOutputs[0], "utf8");
    expect(contactBundle).toContain("ZodError");
    expect(contactBundle).not.toContain('require("zod")');
    expect(contactBundle).not.toContain("require('zod')");
  }, 60000);
});
