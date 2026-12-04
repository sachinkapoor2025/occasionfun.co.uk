# Email marketing campaign IAM final review

Local files only. No AWS operation was performed. The attached `OccasionFunDemoMarketingPolicy` and the demo execution policy file were not edited. The campaign policy remains a separate proposed managed policy.

## Which document is the deployment inline policy

Deployment uses the inline policy on `occasionfun-cloudformation-demo`, name `OccasionFunCloudFormationDemoExecutionPolicy`.

The local file used for that document is `infra/iam/occasionfun-cloudformation-demo-execution-policy.json`.

`JSON.stringify` of that file equals `PolicyDocument` inside `infra/iam/DEMO_EMAIL_MARKETING_LIVE_INLINE_POLICY_RAW.json`.

| Document | Statements | Compact characters | What it is |
| --- | --- | --- | --- |
| Current execution file and recovered live `PolicyDocument` | 26 | 8,759 | The inline policy the last read-only audit captured and the file deployment code treats as that policy |
| `DEMO_CLOUDFORMATION_EXECUTION_POLICY_REVIEW.md` | 29 | 10,201 | An older review of a proposal. It does not match the current file |
| Option A described in `DEMO_EMAIL_MARKETING_IAM_POLICY_RECONCILIATION.md` | 29 | 10,128 | The pre-reconciliation local proposal. It added three lifecycle Denies and one extra production log ARN. Those statements are not in the current file |
| `occasionfun-cloudformation-demo-marketing-policy.json` | 5 | 1,916 | The separate managed policy already created for the first marketing mail resources. Not edited |
| Campaign proposal after this correction | 9 | 3,937 | New managed policy for the campaign resources. Not created in AWS |

Compact size is `JSON.stringify(document).replace(/\s/g, "").length`. The raw wrapper is larger because it also stores `RoleName` and `PolicyName`. The quota applies to the policy document.

The statement-count gap is the three lifecycle Denies that Option A added and the current file does not contain. The character-count gap is those Denies plus the extra production log-stream ARN in the older proposal. The 10,201 figure is another recount of that older proposal, not of the 8,759 live document. This review does not treat either older number as the attached policy.

This task did not call AWS, so the 8,759 figure is the recovered capture compared with the current local file. It is not a new live `GetRolePolicy`.

## Quota

| Policy | Compact size | Quota | Headroom |
| --- | --- | --- | --- |
| Inline execution document | 8,759 | 10,240 for all inline policies on the role | 1,481 |
| Attached marketing managed policy | 1,916 | 6,144 | 4,228 |
| Proposed campaign managed policy | 3,937 | 6,144 | 2,207 |

Managed policies do not consume the inline quota. The corrected campaign document fits its own managed-policy quota. The 10,128 and 10,201 proposals are not applied. Replacing the live inline policy with either of them is not required for campaign creation and is not proposed.

## Explicit Deny analysis

The current 26-statement document has five Deny statements. None of them is a lifecycle Deny for `iam:CreateRole`, `lambda:CreateFunction`, or `logs:CreateLogGroup`.

| Deny | Scope | Effect on campaign resources |
| --- | --- | --- |
| Secret read and write, `cloudformation:DeleteStack`, `dynamodb:DeleteTable`, `events:DeleteRule`, S3 delete and put | `Resource: "*"` | Does not block create. `DeleteTable` is not in the campaign policy. `DeleteRule` on the schedule rule is denied even if another policy Allows it. Secret reads by this execution role stay denied. Campaign SMTP is not in Secrets Manager. |
| `Action: "*"` | Production stack, production leads table, `occasionfun-co-uk-prod-*` functions and log groups, contact SMTP secret, website buckets | Demo names `occasionfun-co-uk-demo-marketing-*` do not match. The production Deny is unchanged. |
| `apigateway:DELETE` | Everything except `arn:aws:apigateway:eu-west-2::/apis/*` | Does not block creating the public unsubscribe API. |
| `apigateway:DELETE` | Contact API `0e6zpkvbkj` | Does not name the new API. |
| API Gateway methods | Production API `k20xd6a2pd` and four other API IDs | Does not name the new API. |

Campaign Allows for roles, functions, log groups, tables, queues, and `events:PutRule` are not cancelled by these Denies. They become usable only after the campaign managed policy is attached. The existing marketing managed policy does not grant the new campaign resources.

`events:DeleteRule` was removed from the campaign proposal. An Allow cannot override the inline Deny, so leaving it in the managed policy would describe a permission the role cannot use. Create and update of the rule use `events:PutRule`, `events:PutTargets`, and `events:RemoveTargets`, which are not in the Deny. Deletion and rollback of the rule remain blocked. An exact exception would be a separate inline-policy change and is not included here.

## Campaign policy before and after this correction

Start of this task: 10 statements, 4,064 compact characters. End: 9 statements, 3,937 compact characters.

| Change | Before | After |
| --- | --- | --- |
| `logs:DescribeLogGroups` on `*` | Present as `DemoMarketingDescribeLogGroups` | Removed. The inline policy already Allows it on `*` |
| `events:DeleteRule` on the schedule rule | Present | Removed. The inline Deny on `*` wins |
| Create event source mapping | `*` with `lambda:FunctionArn` equal to the send function | Unchanged |
| Get, Update, Delete event source mapping | Mapping ARN pattern with the same function condition | Unchanged |
| `lambda:ListEventSourceMappings` | Absent | Still absent |
| DynamoDB | Two campaign tables, no `DeleteTable` | Unchanged |
| `iam:PassRole` | Three campaign roles, `lambda.amazonaws.com` | Unchanged |
| Lambda functions | Three campaign functions | Unchanged |
| SQS | Send queue and DLQ | Unchanged |
| Log groups | Three exact log-group ARNs, no `:log-stream:` | Unchanged |

The exact corrected document is `infra/iam/occasionfun-cloudformation-demo-marketing-campaigns-policy.proposed.json`.

## Action and resource check

| Statement | Actions | Resource | Authorization result |
| --- | --- | --- | --- |
| `DemoMarketingCampaignTables` | Create, describe, update, backup, TTL, and tag actions. No `DeleteTable` | Directory and campaigns table ARNs | `table*` supports these actions |
| `DemoMarketingCampaignRoles` | Create, delete, get, tag, and inline-policy actions | Three `occasionfun-co-uk-demo-marketing-send`, `-schedule`, and `-unsubscribe` roles | `role*` |
| `DemoMarketingCampaignPassRole` | `iam:PassRole` | Those three roles, `iam:PassedToService` `lambda.amazonaws.com` | Supported condition |
| `DemoMarketingCampaignFunctions` | Create, delete, get, update, policy, and tag actions | Three function ARNs | `function` |
| `DemoMarketingCreateEventSourceMapping` | `lambda:CreateEventSourceMapping` | `*` | No resource type. `lambda:FunctionArn` is the supported condition the template can satisfy. Tag conditions are not applied because the mapping has no tags |
| `DemoMarketingEventSourceMapping` | Get, Update, Delete | `arn:aws:lambda:eu-west-2:796174527529:event-source-mapping:*` plus `lambda:FunctionArn` | Required resource type is `eventSourceMapping` |
| `DemoMarketingScheduleRule` | Describe, put, targets, tags. No `DeleteRule` | `arn:aws:events:eu-west-2:796174527529:rule/occasionfun-co-uk-demo-marketing-schedule` | `rule-on-default-event-bus` |
| `DemoMarketingQueues` | Create, delete, attributes, URL, and tag actions | Send queue and DLQ | `queue*` |
| `DemoMarketingCampaignLogs` | Create, delete, retention, and tag actions | Three exact log-group ARNs | `log-group` |

Account `796174527529`. Region `eu-west-2`. No production ARN.

## Wildcard justification

The only `Resource: "*"` in the campaign policy is `lambda:CreateEventSourceMapping`. The service authorization reference gives that action no resource type. The statement is alone and conditioned on the send function ARN.

`event-source-mapping:*` is the UUID pattern for that resource type, not an account-wide Lambda grant. `lambda:FunctionArn` limits it to the send function.

`logs:DescribeLogGroups` is not added. It has no resource type and no condition key, and the inline policy already grants it.

`lambda:ListEventSourceMappings` is not added. It has no resource type and no condition key.

## Lambda role separation

These are resource policies inside the SAM template, not the CloudFormation execution policy.

| Role | Credential and data access |
| --- | --- |
| Admin API | `dynamodb:PutItem` on the marketing credential table. No `GetItem` on that table. It can still read leads for the existing admin product. It invokes the mail function for a test. |
| Marketing mail | `GetItem` on the marketing credential table and rate-limit access. No leads and no contact SMTP secret. |
| Marketing send | `GetItem` on the marketing credential and settings tables, directory and campaign data, and receive/delete on the send queue. No leads and no contact SMTP secret. |
| Marketing schedule | Directory and campaign data, and `sqs:SendMessage` on the send queue. No credential `GetItem`. |
| Marketing unsubscribe | Directory data for the public token lookup. No credential and no queue send. |

Passwords are not returned by the workspace test response. The mail handler rejects a password field in the payload.

## Proposed AWS operations requiring approval

Do not run these until a separate approval. They were not run.

1. Create a managed policy from `infra/iam/occasionfun-cloudformation-demo-marketing-campaigns-policy.proposed.json`.
2. Attach that policy only to `arn:aws:iam::796174527529:role/occasionfun-cloudformation-demo`.
3. Leave `OccasionFunDemoMarketingPolicy` and `OccasionFunCloudFormationDemoExecutionPolicy` unchanged.
4. Do not create or execute a change set in the same step.

A later gate, after the policy is attached, can create an unexecuted change set with the isolated template `infra/contact-api/template.demo-marketing.yaml`, stack `occasionfun-co-uk-contact`, region `eu-west-2`, and the demo execution role. That command is not approved by this review. `samcli-deploy1795862325` stays unexecuted.

Optional later decision, not part of the proposed managed policy: add one `events:DeleteRule` exception for `arn:aws:events:eu-west-2:796174527529:rule/occasionfun-co-uk-demo-marketing-schedule` on the inline Deny. That changes the live inline policy and needs its own approval. Without it, create can proceed and rule deletion cannot.
