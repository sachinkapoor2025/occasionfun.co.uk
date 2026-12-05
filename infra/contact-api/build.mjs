import { build } from "esbuild";
import path from "node:path";
import { fileURLToPath } from "node:url";

const packageRoot = path.dirname(fileURLToPath(import.meta.url));

/**
 * Shared source under the repository src/ directory imports zod.
 * esbuild resolves that import from the source file, which walks up to the
 * repository root and never into this package. A clean runner that has only
 * run `npm ci --prefix infra/contact-api` therefore cannot see zod.
 * nodePaths adds this package's own lockfile install to that search.
 */
export function contactNodePaths() {
  return [path.join(packageRoot, "node_modules")];
}

export const contactBundles = [
  ["src/handler.ts", "dist/handler.js"],
  ["src/chat-idle.ts", "chat-idle-dist/handler.js"],
  ["src/chat-dispatch.ts", "chat-dispatch-dist/handler.js"],
  ["src/chat-email.ts", "chat-email-dist/handler.js"],
];

export async function buildContactBundles() {
  const shared = {
    absWorkingDir: packageRoot,
    bundle: true,
    platform: "node",
    target: "node24",
    format: "cjs",
    external: ["@aws-sdk/*"],
    alias: { "@": path.resolve(packageRoot, "../../src") },
    nodePaths: contactNodePaths(),
  };
  for (const [entry, outfile] of contactBundles) {
    await build({
      ...shared,
      entryPoints: [path.join(packageRoot, entry)],
      outfile: path.join(packageRoot, outfile),
    });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await buildContactBundles();
}
