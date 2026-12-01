import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "infra/**/dist/**",
    "infra/**/node_modules/**",
    "**/.aws-sam/**",
    // Bundle directories produced by the contact, admin, and analytics builds.
    // CI lints a clean checkout before those builds, so this keeps local lint aligned.
    "infra/contact-api/admin-dist/**",
    "infra/contact-api/analytics-dist/**",
    "infra/contact-api/analytics-measure-dist/**",
    "infra/contact-api/analytics-report-dist/**",
    "infra/contact-api/analytics-activity-dist/**",
    "infra/contact-api/chat-idle-dist/**",
    "infra/contact-api/chat-dispatch-dist/**",
    "infra/contact-api/chat-email-dist/**",
  ]),
]);

export default eslintConfig;
