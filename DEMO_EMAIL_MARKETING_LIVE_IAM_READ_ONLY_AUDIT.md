# Demo Email Marketing — live IAM read-only audit

Inspection time: 2026-11-28 09:11 UTC.

No AWS write operation was performed. No policy was replaced, attached, detached, or created. No change set was created and nothing was deployed.

## Account and identity

| Item | Result |
| --- | --- |
| Account | `796174527529` |
| Caller | Assumed role `AWSReservedSSO_AdministratorAccess_34a9613e80846402` |
| IAM reads | Succeeded for both execution roles and every customer-managed policy in the account |
| Region | IAM is global. Both roles were last used in `eu-west-2` |

The account matches. Inspection continued.

## Read-only operations

- `sts get-caller-identity`
- `iam get-role` for `occasionfun-cloudformation-demo` and `occasionfun-cloudformation-production`
- `iam list-role-policies` for both roles
- `iam get-role-policy` for each inline policy
- `iam list-attached-role-policies` for both roles
- `iam list-policies --scope Local`
- `iam get-policy-version` for the default version of every customer-managed policy returned

Character counts use `JSON.stringify(policy).replace(/\s/g, "").length`.

## Marketing policy ARN

The repository does not record an ARN for `infra/iam/occasionfun-cloudformation-demo-marketing-policy.json`. `DEPLOYMENT.md` records only `arn:aws:iam::796174527529:policy/OccasionFunDemoAnalyticsTablesPolicy`. No ARN was invented.

`iam list-policies --scope Local` returned 15 customer-managed policies. None has `marketing` in its name. The default document of every one of those 15 policies was read. None contains the string `marketing`.

There is no live marketing managed policy to attach.

## Demo role

| Item | Live value |
| --- | --- |
| ARN | `arn:aws:iam::796174527529:role/occasionfun-cloudformation-demo` |
| Path | `/` |
| Trust | `cloudformation.amazonaws.com` may call `sts:AssumeRole`. No condition. |
| Inline policy names | `OccasionFunCloudFormationDemoExecutionPolicy` only |
| Permissions boundary | None returned |

### Inline policy

The expected name is present. It is the only inline policy.

| Document | Statements | Non-whitespace characters |
| --- | --- | --- |
| Live `OccasionFunCloudFormationDemoExecutionPolicy` | 26 | 8,759 |
| Local Option A file | 29 | 10,128 |
| Previously reviewed pre-change file | Not the live document | 10,201 was the local count before Option A. The live document is neither number. |

Aggregate inline size on this role: **8,759**. Quota used by the repository: **10,240**. Headroom in the live aggregate: **1,481**.

The local Option A document is 10,128 characters. If it replaced this single inline policy, the aggregate would be 10,128 and the headroom would be 112. That arithmetic fits. It does not make the documents equivalent.

### Comparison with the local Option A file

25 statements are identical. The documents are not an exact match.

The live policy does not contain these three Deny statements, which exist only in the local file:

- `iam:CreateRole` and `iam:DeleteRole`, with `NotResource` for the admin authorizer, admin API, analytics ingest, and `occasionfun-co-uk-demo-marketing-mail` roles
- `lambda:CreateFunction` and `lambda:DeleteFunction`, with `NotResource` for those three functions and `occasionfun-co-uk-demo-marketing-mail`
- `logs:CreateLogGroup` and `logs:DeleteLogGroup`, with `NotResource` for those three log groups and the marketing mail log group

The live document contains no `marketing` string. It contains no `occasionfun-co-uk-demo-analytics-measure` string and no `dynamodb:CreateTable`.

The production `Action: "*"` Deny exists in both documents. The local resource list has one ARN that the live list does not:

`arn:aws:logs:eu-west-2:796174527529:log-group:/aws/lambda/occasionfun-co-uk-prod-*:*`

The live Deny still includes the production stack, production leads table, `function:occasionfun-co-uk-prod-*`, `log-group:/aws/lambda/occasionfun-co-uk-prod-*`, the contact SMTP secret pattern, and the four website bucket ARNs.

Inferred from the documents, not from a simulated call: the live role has no explicit Deny for `lambda:CreateFunction`. `OccasionFunDemoAnalyticsTablesPolicy` Allows `lambda:CreateFunction` on `occasionfun-co-uk-demo-analytics-measure`. That Allow is effective on the live role. Replacing the inline policy with the local file would add a Deny that does not exempt the measure function, so that Allow would stop working. The same replacement would add the role and log-group Denies, which are not on the live role.

### Attached managed policies

No AWS-managed policy is attached. These customer-managed policies are attached:

| Name | ARN | Default version | Characters | Statements | Contains `marketing` |
| --- | --- | --- | --- | --- | --- |
| `OccasionFunDemoApiGatewayTaggingPolicy` | `arn:aws:iam::796174527529:policy/OccasionFunDemoApiGatewayTaggingPolicy` | v1 | 1,017 | 2 | No |
| `OccasionFunDemoAnalyticsReportDeployPolicy` | `arn:aws:iam::796174527529:policy/OccasionFunDemoAnalyticsReportDeployPolicy` | v1 | 3,359 | 7 | No |
| `OccasionFunDemoApiGatewayImportPolicy` | `arn:aws:iam::796174527529:policy/OccasionFunDemoApiGatewayImportPolicy` | v1 | 233 | 1 | No |
| `OccasionFunDemoAnalyticsTablesPolicy` | `arn:aws:iam::796174527529:policy/OccasionFunDemoAnalyticsTablesPolicy` | v2 | 2,204 | 5 | No |
| `OccasionFunDemoApiGatewayStageTaggingPolicy` | `arn:aws:iam::796174527529:policy/OccasionFunDemoApiGatewayStageTaggingPolicy` | v1 | 694 | 2 | No |

The live default document of `OccasionFunDemoAnalyticsTablesPolicy` matches `infra/iam/occasionfun-cloudformation-demo-analytics-tables-policy.json` exactly. Each of these five policies has attachment count 1.

None is a marketing policy. None grants `dynamodb:GetItem` or `dynamodb:PutItem`. None names the leads table, a production resource, or Secrets Manager.

## Production role

| Item | Live value |
| --- | --- |
| ARN | `arn:aws:iam::796174527529:role/occasionfun-cloudformation-production` |
| Path | `/` |
| Trust | `cloudformation.amazonaws.com` may call `sts:AssumeRole`. Statement id `CloudFormationAssume`. |
| Inline policy | `OccasionFunProductionCloudFormationExecution` only |
| Attached managed policies | None |

The production inline document has 10 statements and 3,522 non-whitespace characters. It does not contain `marketing` or `occasionfun-co-uk-demo-marketing`.

The marketing managed policy is not attached. No demo marketing resource ARN appears in the production role’s policies.

## Local Option A file

Rechecked in this inspection:

| Check | Result |
| --- | --- |
| JSON | Valid |
| Marketing exceptions | The mail role, function, and log group only |
| Wildcard in those three lists | None |
| Production ARN in those three lists | None |
| `:log-stream:` in the log Deny | None |
| Log Deny actions | `logs:CreateLogGroup` and `logs:DeleteLogGroup` only |
| Production `Action: "*"` Deny | Present, including the `prod-*:*` log ARN |
| `analytics-measure` in the lifecycle exceptions | Absent |
| Data-plane `GetItem` or credential-table ARN | Absent |
| Character count | 10,128 |

The local marketing file is separate, valid JSON, 2,028 characters, and still has statements `DemoMarketingTables`, `DemoMarketingMailRole`, `DemoMarketingMailPassRole`, `DemoMarketingMailFunction`, and `DemoMarketingMailLogs`. There is no live document to compare it with.

## Decision matrix

| Check | Result | Evidence | Action needed |
| --- | --- | --- | --- |
| Correct AWS account | PASS | `sts get-caller-identity` returned `796174527529` | None |
| Demo role found | PASS | `arn:aws:iam::796174527529:role/occasionfun-cloudformation-demo` | None |
| Expected inline policy found | PASS | Only inline name is `OccasionFunCloudFormationDemoExecutionPolicy` | None |
| Live inline policy matches local Option A | FAIL | Live is 26 statements and 8,759 characters. Local is 29 statements and 10,128. Live has no lifecycle Deny. Production log Deny differs by one ARN | Do not replace the live policy until that full delta is accepted |
| Aggregate inline policy size within quota | PASS | One inline policy, 8,759 of 10,240. Local file would also fit as a replacement, at 10,128 | None for size alone |
| Marketing policy exists | FAIL | No ARN in the repository. No customer-managed policy name or document contains `marketing` | There is no existing policy to attach |
| Marketing policy document matches local | NOT VERIFIED | No live marketing policy document exists | Cannot compare |
| Marketing policy attached to Demo role | WARNING | Not attached. The policy is also absent from the account | Do not attach anything in this task |
| Marketing policy attached to Production role | PASS | Production has no managed policies | Do not attach it there |
| Demo marketing ARNs present in Production policies | PASS | Production inline document has no marketing ARN | None |
| Marketing policy attached to any other role | PASS | No marketing policy exists. All 15 customer-managed default documents were searched | None |
| Demo/Production isolation | WARNING | Production role has no marketing permissions. The live demo production Deny omits `log-group:/aws/lambda/occasionfun-co-uk-prod-*:*`, which the local file denies | Review that difference before any replacement |

## Final recommendation

**B. NOT READY — RESOLVE BLOCKERS**

1. The live demo inline policy is not the reviewed Option A document, and it is not the earlier 10,201-character document. It has no `iam:CreateRole`, `lambda:CreateFunction`, or `logs:CreateLogGroup` Deny. Replacing it with the local file would add those Denies. The new `CreateFunction` Deny does not exempt `occasionfun-co-uk-demo-analytics-measure`, whose CreateFunction Allow is currently effective through the attached analytics policy.
2. The same replacement would add `arn:aws:logs:eu-west-2:796174527529:log-group:/aws/lambda/occasionfun-co-uk-prod-*:*` to the production `Action: "*"` Deny. That ARN is not in the live Deny.
3. The marketing managed policy is not in this account, and the repository does not give it an ARN. There is no existing policy to attach to the demo role.

This report does not authorise `put-role-policy`, `create-policy`, `attach-role-policy`, or any other write.

## Confirmation

No AWS write operation was performed.
