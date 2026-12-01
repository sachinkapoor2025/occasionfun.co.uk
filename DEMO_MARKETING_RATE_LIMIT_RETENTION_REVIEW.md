# Marketing rate-limit table retention

Local template change only. No AWS command was run. No change set was created. Nothing was deployed. No IAM policy was edited or attached.

## Template change

`MarketingRateLimitTable` in `infra/contact-api/template.yaml` now follows the settings and credential tables:

```yaml
MarketingRateLimitTable:
  Type: AWS::DynamoDB::Table
  Condition: DeployAdminApi
  DeletionPolicy: Retain
  UpdateReplacePolicy: Retain
```

The table name, keys, billing mode, TTL, and encryption are unchanged. `dynamodb:DeleteTable` was not added to the marketing managed policy or the Demo execution policy. The execution policy file was not modified.

CloudFormation will no longer need `dynamodb:DeleteTable` to remove this table during stack deletion or replacement. The inline execution policy still denies `dynamodb:DeleteTable` on `*`. That deny no longer conflicts with this resource’s delete path.

The production renderer still strips the demo marketing region, so these two lines are not part of the production template.

## Tests

Root:

`npx vitest run tests/marketing-boundary.test.ts tests/marketing-iam.test.ts tests/demo-iam-reconciliation.test.ts tests/demo-cloudformation-execution-policy.test.ts tests/deployment-safety.test.ts tests/admin-identity-template.test.ts`

Result: 6 files passed, 70 tests passed, 0 failed.

Contact template:

`npx vitest run test/template-environment.test.ts` in `infra/contact-api`

Result: 1 file passed, 14 tests passed, 0 failed.

The new boundary test checks that all three marketing tables contain both `DeletionPolicy: Retain` and `UpdateReplacePolicy: Retain`, that the marketing policy does not contain `dynamodb:DeleteTable`, and that the execution policy still parses equal to the recovered live document. The live document’s existing `DeleteTable` Deny is still present.

## Files changed

- `infra/contact-api/template.yaml`
- `tests/marketing-boundary.test.ts`
- `DEMO_MARKETING_RATE_LIMIT_RETENTION_REVIEW.md`

## Remaining concerns

Not applied to AWS.

1. After a future demo stack update, deleting the stack leaves `occasionfun-co-uk-demo-marketing-rate-limits` in the account. The CloudFormation role still cannot delete it. An operator with a separate permission would have to delete it deliberately.
2. A replacement also leaves the previous table. The physical name is fixed, so a replacement that requires a new table with the same name can still fail until the retained table is removed outside this role.
3. Point-in-time recovery on this table remains off. TTL on `expiresAt` is unchanged.
4. The marketing managed policy is still not attached, and this change was not deployed.
