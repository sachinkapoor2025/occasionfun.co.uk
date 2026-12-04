# OccasionFun email marketing — Stage 1 remediation report

The packaging blocker from `DEMO_EMAIL_MARKETING_STAGE_1_SOURCE_AUDIT.md` is fixed locally. No IAM policy, production resource, AWS CLI command, change set, or deployment was run. Nothing was committed or pushed.

## Files changed

- `scripts/stage-admin-bundle.mjs`
- `tests/admin-bundle-stage.test.ts`
- `infra/admin/test/marketing-mail.test.ts`
- `.github/workflows/ci-cd.yml` — demo package checks only

`infra/admin/package.json` already builds `dist/handler.js` and `dist/mail.js`. The Lambda handler names stayed `handler.api`, `handler.authorizer`, and `mail.handler`.

These files were not modified:

- `infra/iam/occasionfun-cloudformation-demo-execution-policy.json`
- `infra/iam/occasionfun-cloudformation-demo-marketing-policy.json`
- `infra/iam/DEMO_EMAIL_MARKETING_LIVE_INLINE_POLICY_RAW.json`
- `infra/contact-api/template.yaml`
- Production workflow steps and workflow triggers

`.github/workflows/ci-cd.yml` already had unrelated uncommitted edits. Those edits were left in place.

## Staging

`stageAdminBundle` still clears and recreates the target directory, refuses a target that overlaps the contact `dist` directory, and leaves the contact bundle's `handler.js` unmodified.

It now requires both compiled files before it clears the target:

- `infra/admin/dist/handler.js`
- `infra/admin/dist/mail.js`, beside the handler unless `mailSource` is passed

A missing handler fails with `The admin handler bundle is missing. Build infra/admin first.` A missing mail bundle fails with `The marketing mail bundle is missing. Build infra/admin first.` Either failure happens before the target directory is removed. Empty copies are rejected. Source maps and other files in the build directory are not copied.

Before this change, a successful stage wrote only `infra/contact-api/admin-dist/handler.js`.

After `npm run build` in `infra/admin` and `node scripts/stage-admin-bundle.mjs`, that directory contains exactly:

| File | Bytes |
| --- | ---: |
| `handler.js` | 92,808 |
| `mail.js` | 456,057 |

The compiled admin bundle exports `api` and `authorizer`. The compiled mail bundle exports `handler`. Esbuild reported those outputs as 90.6kb and 445.4kb.

## CI package verification

Demo checks were added in two existing steps. Production deployment commands, the production template render, and the `on` triggers were not changed.

Validate job, `Confirm demo analytics resources survive rendering and packaging`:

- `infra/contact-api/admin-dist/handler.js`
- `infra/contact-api/admin-dist/mail.js`
- `infra/contact-api/.aws-sam/build/AdminApiFunction/handler.js`
- `infra/contact-api/.aws-sam/build/MarketingMailFunction/mail.js`
- built template contains `Handler: handler.api` and `Handler: mail.handler`
- admin artifact contains `api: () => api`
- mail artifact contains `handler: () => handler`
- each artifact byte-matches the staged file

`deploy-demo`, `Confirm the demo package has no retained permission`, checks the same files with paths relative to `infra/contact-api`. A missing mail handler fails the job through `test -f`.

The local SAM build showed this layout. SAM copies the shared `admin-dist/` directory into both `AdminApiFunction` and `MarketingMailFunction`. The built template keeps `Handler: handler.api` with `CodeUri: AdminApiFunction`, and `Handler: mail.handler` with `CodeUri: MarketingMailFunction`.

## Failed SMTP reservation test

`keeps the reserved slot when SMTP send throws` in `infra/admin/test/marketing-mail.test.ts`:

1. The handler reserves the recipient before `send`.
2. During `send`, another reservation with a one-recipient cap is already `limited`.
3. `send` throws.
4. The handler returns `{ ok: false, error: "rejected" }` and does not include the SMTP text.
5. A reservation after the failure is still `limited`, so the slot was not rolled back.

The default limits remain 5 per admin and 3 per recipient in 15 minutes. The test passes a one-recipient cap through the existing `limits` argument. This test passed.

## Commands and results

| Command | Result |
| --- | --- |
| `npm run build` in `infra/admin` | `dist/handler.js` and `dist/mail.js` written |
| `node scripts/stage-admin-bundle.mjs` | staged both files |
| `npx vitest run tests/admin-bundle-stage.test.ts` | 1 file, 3 tests passed |
| `npx vitest run test/marketing-mail.test.ts` in `infra/admin` | 1 file, 9 tests passed |
| `npx vitest run` of the root IAM, deployment, marketing, and staging files | 9 files, 81 tests passed |
| `npm test` in `infra/admin` | 5 files, 84 tests passed |
| `npx vitest run` in `infra/contact-api` | 4 files, 41 tests passed |
| `npm run typecheck` at the repository root | passed |
| `npm run typecheck` in `infra/admin` | passed |
| `npm run typecheck` in `infra/contact-api` | passed |

## SAM build

Local command, from `infra/contact-api`, after rendering the gitignored demo template:

`sam build --template template.demo.yaml`

SAM CLI 1.169.0 reported `Build Succeeded`. It copied `admin-dist` for `AdminApiFunction` and `MarketingMailFunction`. No AWS CLI command, change set, or deploy was run.

Artifact inspection:

- `AdminApiFunction/handler.js` matches staged `handler.js` (92,808 bytes) and contains `api: () => api` and `authorizer: () => authorizer`.
- `MarketingMailFunction/mail.js` matches staged `mail.js` (456,057 bytes) and contains `handler: () => handler`.
- Built template handlers are `handler.api` and `mail.handler`.

`template.demo.yaml`, `admin-dist/`, and `.aws-sam/` are gitignored.

## Remaining warnings

These were outside this remediation and are still open:

- `logs:DescribeLogGroups` is not granted. It was not added.
- The rate-limit transaction has not been invoked against DynamoDB.
- A credential write and the following settings write are still two calls.
- The marketing board's rate-limit message is still not covered by `tests/admin-marketing.test.tsx`.
- Live SMTP, API Gateway, and the attached IAM policy were not exercised.
- Campaign sending remains unimplemented.

## Blockers

The Stage 1 packaging blocker is closed in source and in the local SAM artifacts. No new blocker was found. Deployment is still waiting for review.

## Confirmation

No IAM policy, trust policy, permissions boundary, marketing credential design, contact SMTP secret, or production template behaviour was changed. No AWS CLI command, CloudFormation change set, or deployment was executed. Branch `demo` was not committed or pushed.
