# Demo CloudFormation execution policy — review and change proposal

This is a proposal. No IAM policy, application file, deployment script, or live AWS resource was changed. No AWS CLI or SDK call was made. Live attachment of these documents was not inspected.

Character counts use the repository test method: `JSON.stringify(policy).replace(/\s/g, "").length` from `tests/demo-cloudformation-execution-policy.test.ts`. This audit recomputed the current inline document with that method.

## 1. Executive summary

The blocker is real and was rechecked in the current files. `occasionfun-cloudformation-demo` is the only role the demo deploy scripts will pass to CloudFormation. Its inline policy denies `iam:CreateRole`, `iam:DeleteRole`, `lambda:CreateFunction`, `lambda:DeleteFunction`, `logs:CreateLogGroup`, and `logs:DeleteLogGroup` for every resource except three existing demo functions, their roles, and their log groups. The marketing mail role, function, and log group are not in those exceptions.

The customer-managed marketing policy already Allows those exact resources. That Allow does not override the explicit Deny. Attaching it, by itself, does not let the demo deploy create the mail function.

The inline document is 10,201 characters. The quota used by the test is 10,240. Adding the marketing role, function, log group, and log-stream ARNs to the existing Deny exceptions produces 10,567 characters, 327 over the quota.

Recommended option: **Option A, with one reduction that does not grant new resources.** Remove the three `:log-stream:` ARNs from the `logs:CreateLogGroup` / `logs:DeleteLogGroup` Deny exceptions, and add only:

- `arn:aws:iam::796174527529:role/occasionfun-co-uk-demo-marketing-mail`
- `arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-demo-marketing-mail`
- `arn:aws:logs:eu-west-2:796174527529:log-group:/aws/lambda/occasionfun-co-uk-demo-marketing-mail`

That proposed inline document is **10,128** characters, **112 under** the quota. Then attach the existing marketing managed policy to `occasionfun-cloudformation-demo` only. Both steps are required. The Deny change removes the explicit block. The managed Allow is what permits the new resources. Neither step alone is enough.

Do not attach the marketing policy to `occasionfun-cloudformation-production`.

## 2. Current policy structure and exact blockers

Verified from `infra/iam/occasionfun-cloudformation-demo-execution-policy.json`.

The file has 29 statements and no statement IDs. The test `stays under the inline policy quota` expects exactly 10,201 characters. This audit’s recount is 10,201. Headroom is 39.

Three Deny statements are the marketing blockers:

| Lines | Actions | Exceptions (`NotResource`) |
| --- | --- | --- |
| 209–220 | `iam:CreateRole`, `iam:DeleteRole` | admin-authorizer role, admin-api role, analytics-ingest role |
| 221–232 | `lambda:CreateFunction`, `lambda:DeleteFunction` | the same three function names |
| 233–247 | `logs:CreateLogGroup`, `logs:DeleteLogGroup` | those three log groups, plus three `:log-stream:` ARNs |

`occasionfun-co-uk-demo-marketing-mail` does not appear in this file.

Separate Denies that this proposal does not change:

- Lines 138–154: `Deny` on `*` for secret mutation, `cloudformation:DeleteStack`, `dynamodb:DeleteTable`, `events:DeleteRule`, and S3 delete/put.
- Lines 156–170: `Deny` `Action: "*"` on the production stack, production leads table, `occasionfun-co-uk-prod-*` functions and log groups, the contact SMTP secret, and the website buckets.
- Lines 248–282: API Gateway delete restrictions, including a deny of specific API IDs.

`dynamodb:CreateTable` is not in any Deny. `iam:PassRole`, `lambda:AddPermission`, and `logs:PutRetentionPolicy` are not in the lifecycle Deny. Those actions are blocked today only by the default implicit deny, unless another statement Allows them.

The marketing managed policy (`infra/iam/occasionfun-cloudformation-demo-marketing-policy.json`) is 2,028 characters by the same count. It Allows control-plane DynamoDB actions on the three demo marketing tables, and role, PassRole, function, and log lifecycle on `occasionfun-co-uk-demo-marketing-mail` only. It does not Allow data-plane `GetItem` or `PutItem`, `DeleteTable`, Secrets Manager, the leads table, or any production name.

Inferred from IAM evaluation, not from a live call: an explicit Deny applies even when another policy Allows the same action and resource. The marketing Allow cannot create an exception to the inline Deny. An exception exists only when the Deny’s `NotResource` list includes that exact ARN, or the Deny is removed.

## 3. Deployment-role and CloudFormation execution flow

Verified from the scripts and `DEPLOYMENT.md`.

| Environment | Stack | Execution role the scripts pass |
| --- | --- | --- |
| demo | `occasionfun-co-uk-contact` | `arn:aws:iam::796174527529:role/occasionfun-cloudformation-demo` |
| prod | `occasionfun-co-uk-prod-contact` | `arn:aws:iam::796174527529:role/occasionfun-cloudformation-production` |

`scripts/deploy-contact-stack.sh` lines 61–80 and 259–261, and `cloudFormationRole` in `scripts/deploy-contact-stack-windows.mjs` lines 161–187, select that role. A demo run that asks for any other role stops before AWS. A production run that asks for the demo role stops before AWS. `sam deploy` is called with `--role-arn` set to that role.

Inferred from CloudFormation’s service-role behaviour: with `--role-arn`, CloudFormation assumes that role and uses it for resource APIs such as `iam:CreateRole`, `lambda:CreateFunction`, `logs:CreateLogGroup`, and `dynamodb:CreateTable`. The caller still needs permission to call CloudFormation and `iam:PassRole` on that execution role. This repository does not contain the caller’s identity policy. `DEPLOYMENT.md` says the repository does not create `occasionfun-cloudformation-demo`, and that operators replace one inline policy named `OccasionFunCloudFormationDemoExecutionPolicy` rather than adding a second inline policy. Whether the live role has that name, and whether other inline or managed policies are already attached, was not checked.

`DEPLOYMENT.md` also states that IAM role inline-policy quota is the aggregate size of inline policies on the role, and that customer-managed policies have a separate 6,144-character quota. This audit did not re-derive those quotas from AWS. The repository test enforces 10,240 for this inline document and 6,144 for the analytics managed policy.

The deploy scripts do not call `put-role-policy` or `attach-role-policy`. They do not read the marketing policy file. Attaching it remains a separate operator step.

## 4. Required resources and permissions

Verified from `infra/contact-api/template.yaml` in the demo marketing region.

| Resource | Physical name | APIs the execution role must be allowed to call |
| --- | --- | --- |
| `MarketingCredentialTable` | `occasionfun-co-uk-demo-marketing-credentials` | `dynamodb:CreateTable` and the describe/update/tag actions already in the managed policy. Not `DeleteTable`. Not `GetItem`. |
| `MarketingRateLimitTable` | `occasionfun-co-uk-demo-marketing-rate-limits` | Same. |
| `MarketingSettingsTable` | `occasionfun-co-uk-demo-marketing-settings` | Same. This table was already in the managed policy. |
| `MarketingMailRole` | `occasionfun-co-uk-demo-marketing-mail` | `iam:CreateRole`, `DeleteRole`, `GetRole`, `PutRolePolicy`, `GetRolePolicy`, `DeleteRolePolicy`, `ListRolePolicies`. `iam:PassRole` to `lambda.amazonaws.com` only. |
| `MarketingMailFunction` | `occasionfun-co-uk-demo-marketing-mail` | `lambda:CreateFunction`, `DeleteFunction`, and the get/update/permission/tag actions in the managed policy. |
| `MarketingMailLogGroup` | `/aws/lambda/occasionfun-co-uk-demo-marketing-mail` | `logs:CreateLogGroup`, `DeleteLogGroup`, retention, and tag actions in the managed policy. |
| `MarketingMailInvokePermission` | resource policy on that function | `lambda:AddPermission` and `RemovePermission`. These are not in the lifecycle Deny. |

The template does not set tags on the mail role. The managed role statement does not include `iam:TagRole`. That matches the inline Allow already used for the three existing demo roles. No extra tag action is proposed.

The admin role update that adds `PutItem` on the credential table and `InvokeFunction` on the mail function is `iam:PutRolePolicy` on `occasionfun-co-uk-demo-admin-api`. That role is already in the inline Allow (lines 293–308). The CreateRole Deny does not cover `PutRolePolicy`. No new exception is required for that update.

## 5. Comparison of Options A–D

### Option A — Narrow the existing Deny exceptions

Add only the marketing role, function, and log-group ARNs to the three `NotResource` lists.

To fit the quota, also remove the three existing `:log-stream:` entries from the log Deny. Those entries are not log-group ARNs. Inferred from the IAM action reference: `logs:CreateLogGroup` and `logs:DeleteLogGroup` apply to a log group, not a log stream. Removing the stream ARNs does not add a log group that can be created. It stops exempting a resource type those two actions do not use.

| Question | Answer |
| --- | --- |
| Permissions affected | The three lifecycle Denies gain three exact exceptions. Three stream ARNs leave the log Deny. No Allow is added to the inline document. |
| Security | Other roles, functions, and log groups stay denied. Production `Action: "*"` Deny is unchanged. |
| Explicit Deny | Kept. Only its exception list changes. |
| Other demo resources | The three existing functions stay exempt. No wildcard is introduced. |
| Production | Not affected by this edit. |
| Size | Naive add, keeping stream ARNs: **10,567** (327 over). Recommended edit: **10,128** (112 under). |
| Operations | One `put-role-policy` of the existing inline policy, then attach the marketing managed policy to the demo role. |
| Tests | Recount characters. Assert the new ARNs and the absence of `*` and production names in those lists. Assert the production Deny statement is unchanged. |

### Option B — Restructure to save space

Merging the three Deny statements into one statement, while keeping every current ARN and adding the marketing ARNs, produces **10,477** characters, still **237 over**. Merging is not enough if the stream ARNs stay.

The viable size refactor is to delete the three lifecycle Deny statements from the inline policy and place them, including the marketing exceptions, in the marketing managed policy.

| Document | Characters | Quota |
| --- | --- | --- |
| Inline policy with those three statements removed | 8,846 | 1,394 under 10,240 |
| Marketing managed policy plus that Deny | 3,685 | 2,459 under 6,144 |

| Question | Answer |
| --- | --- |
| Permissions affected | Same exceptions as Option A, but the Deny no longer lives in the inline policy. |
| Security | Detaching the managed policy would remove the CreateRole, CreateFunction, and CreateLogGroup Deny entirely. Today that Deny cannot be removed without editing the inline policy. This is a weaker place to keep the guard. |
| Explicit Deny | Moved, not deleted, if the managed policy stays attached. |
| Other demo resources | Same exception list, so other names stay denied while the managed policy is attached. |
| Production | The inline production `Action: "*"` Deny can stay where it is. This option does not need to move it. |
| Size | Fits both quotas. |
| Operations | Attach the managed policy first, while the inline Deny still blocks everything new. Only then replace the inline policy. The reverse order opens creation of every role, function, and log group until the managed Deny is attached. |
| Tests | Same ARN assertions, plus a test that the inline document no longer contains those three Denies and the managed document does. |

Option B is a fallback if the stream-ARN removal in Option A is rejected. It is not the first choice.

### Option C — A separate marketing deployment role

The scripts accept only `occasionfun-cloudformation-demo` for this stack. A second role would be rejected before AWS is called. CloudFormation uses one role for the stack operation that must also update `AdminApiRole` in the same template. A second role would require a stack split, a script change, and an administrator who can create that role outside the current Deny. That is more moving parts, and it does not avoid a Deny exception if the same execution role still creates the function.

Not recommended for this deploy path.

### Option D — Do not create the new function

Putting the mail handler on `occasionfun-co-uk-demo-admin-api` would avoid `CreateFunction`, `CreateRole`, and `CreateLogGroup`. It would also put the password read on the admin role, which is the isolation the final verification report required. Not recommended.

No other least-privilege path fits this single-stack deploy without either an exception on the existing Deny or moving that Deny.

## 6. Recommended option

**Option A, plus removal of the three log-stream exceptions, plus attachment of the existing marketing managed policy to the demo role only.**

Justification:

- The explicit Deny stays in the inline policy, so detaching the marketing policy cannot open `CreateFunction` for every function.
- The exception list stays exact ARNs. It does not become `occasionfun-co-uk-demo-*`.
- The production Deny is not edited.
- The managed policy file already has the Allows and does not need a broader edit.
- The resulting inline document fits, at 10,128 characters.
- Naive Option A does not fit. Option B fits but moves the guard to a detachable policy. Option C fights the scripts. Option D undoes the credential split.

Apply in this order:

1. Replace the inline policy with the version whose Deny exceptions include the three marketing ARNs and omit the three log-stream ARNs. There is still no inline Allow for the marketing function, so creation stays implicitly denied. Every other new function stays explicitly denied.
2. Attach `occasionfun-cloudformation-demo-marketing-policy.json` to `occasionfun-cloudformation-demo` only. The Allow then applies, and the Deny no longer matches those three ARNs.

Do not attach that policy to the production role. Do not add a second inline policy. `DEPLOYMENT.md` says the inline quota is the total of all inline policies on the role.

## 7. Example policy changes

Proposal only. These fragments are not a patch, and they were not written into the policy file.

### 7.1 Role Deny exception

Current `NotResource` for `iam:CreateRole` and `iam:DeleteRole` stays as it is, with one ARN added:

```json
"NotResource": [
  "arn:aws:iam::796174527529:role/occasionfun-co-uk-demo-admin-authorizer",
  "arn:aws:iam::796174527529:role/occasionfun-co-uk-demo-admin-api",
  "arn:aws:iam::796174527529:role/occasionfun-co-uk-demo-analytics-ingest",
  "arn:aws:iam::796174527529:role/occasionfun-co-uk-demo-marketing-mail"
]
```

### 7.2 Function Deny exception

```json
"NotResource": [
  "arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-demo-admin-authorizer",
  "arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-demo-admin-api",
  "arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-demo-analytics-ingest",
  "arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-demo-marketing-mail"
]
```

### 7.3 Log-group Deny exception

Remove the three ARNs that end in `:log-stream:`. Keep the three existing log groups. Add the marketing log group only:

```json
"NotResource": [
  "arn:aws:logs:eu-west-2:796174527529:log-group:/aws/lambda/occasionfun-co-uk-demo-admin-authorizer",
  "arn:aws:logs:eu-west-2:796174527529:log-group:/aws/lambda/occasionfun-co-uk-demo-admin-api",
  "arn:aws:logs:eu-west-2:796174527529:log-group:/aws/lambda/occasionfun-co-uk-demo-analytics-ingest",
  "arn:aws:logs:eu-west-2:796174527529:log-group:/aws/lambda/occasionfun-co-uk-demo-marketing-mail"
]
```

Do not add `arn:...:log-group:/aws/lambda/occasionfun-co-uk-demo-marketing-mail:log-stream:` to the Deny. `CreateLogGroup` does not use that resource.

The inline Allow statements for the three existing functions stay unchanged. The marketing Allow stays in the managed policy. Do not copy it into the inline document. That would spend the remaining 112 characters and duplicate the managed policy.

The production statement at lines 156–170 is not part of this proposal.

## 8. Before and after size

Method: `JSON.stringify(policy).replace(/\s/g, "").length`. Computed in memory. The policy file on disk was not modified.

| Document | Characters | Against quota |
| --- | --- | --- |
| Current inline policy | 10,201 | 39 under 10,240 |
| Option A if the four new ARNs are added and the stream exceptions stay | 10,567 | 327 over 10,240 |
| Three Denies merged into one, stream exceptions kept, marketing ARNs added | 10,477 | 237 over 10,240 |
| **Recommended inline policy** | **10,128** | **112 under 10,240** |
| Current marketing managed policy | 2,028 | 4,116 under 6,144 |
| Inline policy if the three lifecycle Denies are deleted (Option B) | 8,846 | 1,394 under 10,240 |
| Marketing managed policy if those Denies are moved into it (Option B) | 3,685 | 2,459 under 6,144 |

The recommended inline size is smaller than the current file by 73 characters, because the three removed stream ARNs are longer than the three added ARNs.

## 9. Security risks and mitigations

| Risk | Mitigation |
| --- | --- |
| A wildcard exception such as `function:occasionfun-co-uk-demo-*` would let this role create further functions later. | The proposal names one role, one function, and one log group. Tests should reject `*` in those three lists. |
| Attaching the managed Allow without changing the Deny does nothing useful, and can look like progress. | Do not treat attachment as the fix. Change the Deny first. Creation remains implicitly denied until the Allow is attached. |
| Changing the Deny before the Allow is attached. | Safe. Implicit deny covers the new ARNs. Explicit deny still covers every other new role, function, and log group. |
| Removing the stream ARNs accidentally allows a new log group. | Those values are stream ARNs. The log-group ARNs for the three existing functions stay on the list. Inferred from the IAM action table: these two log actions do not authorize against a stream ARN. |
| The marketing Allow includes `DeleteRole` and `DeleteFunction` for that one name. | The same actions already exist for the three current demo functions. `dynamodb:DeleteTable` stays denied on `*`. The production `Action: "*"` Deny stays. |
| Detaching the marketing policy later. | Under Option A, detach removes the Allow only. The Deny remains inline. That is why Option A is preferred to Option B. |
| `PassRole` of the mail role to a service other than Lambda. | The managed statement conditions `iam:PassedToService` to `lambda.amazonaws.com`. |
| This role reading the marketing password. | The managed policy has no `dynamodb:GetItem` or `PutItem`. The execution role is not the mail function’s role. |

The analytics managed policy already Allows `CreateFunction` on `occasionfun-co-uk-demo-analytics-measure`, and the inline Deny does not exempt that function. The test `does not contain occasionfun-co-uk-demo-analytics-measure` locks that gap. It is evidence that a managed Allow is not an exception. This proposal does not change the analytics policy.

## 10. Tests required before implementation

Update `tests/demo-cloudformation-execution-policy.test.ts` in the implementation change, not in this review.

- Recompute the inline character count and expect **10,128**.
- Expect `lambda:CreateFunction` `NotResource` to be the three current function ARNs plus the marketing function ARN, and nothing else.
- Expect the role Deny to add only the marketing role ARN.
- Expect the log Deny to add only the marketing log-group ARN and to contain no `:log-stream:` value.
- Expect the production `Action: "*"` statement’s resource list to be unchanged.
- Expect the document to still deny `dynamodb:DeleteTable` on `*`, and to still deny secret mutation on `*`.
- Expect no `occasionfun-co-uk-prod` and no `function:*` in the three lifecycle lists.
- Keep the marketing managed policy test: demo table ARNs only, no data-plane read, no leads, no production, and no attach call in the deploy scripts.
- Update the stored authorization hash only in the same change that edits the inline file, and record that the hash is supposed to change because the exception list changed.
- Do not weaken the test that rejects a second inline policy or an attach performed by the deploy script.

Run those tests locally before anyone calls `put-role-policy`.

## 11. Demo-only deployment verification plan

After the policy edit is approved and applied by an operator:

1. Confirm the inline policy on `occasionfun-cloudformation-demo` matches the new file, and that the marketing managed policy is attached to that role only.
2. Run the existing demo change-set command with `--no-execute`. The scripts already refuse to execute on the Windows runner and can stop after inspection on the shell runner.
3. Confirm the change set adds only the marketing logical IDs already listed in `MARKETING_UPDATE_ADDITIONS`, and that `findUnsafeChanges` is called with `environment: "demo"`.
4. Confirm the rendered production template still has none of the marketing names. That check already exists and does not require AWS.
5. Do not execute the change set until that inspection is accepted. This review does not authorize execution.

## 12. Production isolation

Verified from the repository, not from a live production role:

- The production Deny at lines 156–170 is `Action: "*"` on the production stack, production leads table, `occasionfun-co-uk-prod-*` functions and log groups, the contact SMTP secret, and the website buckets. The proposal does not edit that statement.
- Demo scripts reject the production role. Production scripts reject the demo role (`deploy-contact-stack.sh` lines 61–80).
- `scripts/render-contact-template.mjs` strips `# BEGIN DEMO MARKETING RESOURCES` and fails the production render if marketing names remain.
- `marketingAdditionsAllowed` in `scripts/assert-safe-change-set.mjs` is true only when `environment === "demo"`.
- The marketing managed policy’s resource ARNs are demo names in `eu-west-2` account `796174527529`. It has no production resource.
- `DEPLOYMENT.md` says not to attach the demo policies to `occasionfun-cloudformation-production`.

This file does not prove the live production role’s policy. It proves the repository will not select that role for a demo deploy and will not select the demo role for a production deploy.

## 13. Questions for an AWS operator

Live IAM was not read. These points need a person with IAM access:

1. Does the inline policy attached to `occasionfun-cloudformation-demo` still match this file, including the 10,201-character count and the policy name `OccasionFunCloudFormationDemoExecutionPolicy`?
2. Are any other inline policies already attached to that role? The documented quota is the sum of all inline policies, not 10,240 for each one.
3. Is the marketing managed policy already attached anywhere? The scripts do not attach it. It must not be attached to the production role.
4. Is the analytics-measure CreateFunction Allow still blocked by this same Deny, and is that intentional? This proposal does not change it.
5. After the inline update, attach the marketing policy only to `occasionfun-cloudformation-demo`. Confirm the production role’s attached policies did not change.

## What was verified, inferred, or not checked

| Item | Basis |
| --- | --- |
| Deny statements, ARNs, 10,201 characters, script role selection, template names, managed policy contents | Read from the repository and recomputed locally |
| Explicit Deny overriding Allow | IAM policy evaluation rules, not a live simulation |
| `CreateLogGroup` / `DeleteLogGroup` not using a log-stream ARN | AWS IAM action resource types, not a live call |
| CloudFormation using the `--role-arn` role for resource APIs | CloudFormation service-role behaviour, consistent with the scripts |
| Live policies, attachments, and the caller’s identity policy | Not verified. No AWS API was called |

Do not implement this proposal until it is reviewed and explicitly approved.
