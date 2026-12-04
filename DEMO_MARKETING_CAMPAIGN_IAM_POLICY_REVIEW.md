# Demo marketing campaign IAM policy review

Reviewed file: `infra/iam/occasionfun-cloudformation-demo-marketing-campaigns-policy.proposed.json`

Account `796174527529`, region `eu-west-2`. This document is a proposed policy only. It is not created or attached in AWS. The attached `OccasionFunDemoMarketingPolicy` and the demo execution policy were not modified.

Authorization evidence is the AWS Service Authorization Reference fetched for this review:

- [AWS Lambda](https://docs.aws.amazon.com/service-authorization/latest/reference/list_awslambda.html)
- [Amazon CloudWatch Logs](https://docs.aws.amazon.com/service-authorization/latest/reference/list_amazoncloudwatchlogs.html)
- [Amazon DynamoDB](https://docs.aws.amazon.com/service-authorization/latest/reference/list_amazondynamodb.html)
- [AWS Identity and Access Management](https://docs.aws.amazon.com/service-authorization/latest/reference/list_awsidentityandaccessmanagementiam.html)
- [Amazon EventBridge](https://docs.aws.amazon.com/service-authorization/latest/reference/list_amazoneventbridge.html)
- [Amazon SQS](https://docs.aws.amazon.com/service-authorization/latest/reference/list_amazonsqs.html)

The log-group handler permission list is the published `AWS::Logs::LogGroup` resource schema (`handlers.create`, `handlers.read`, `handlers.update`, `handlers.delete`, and `handlers.list`).

## Findings and corrections

### Finding 1 — event source mapping actions were grouped incorrectly

The original `DemoMarketingEventSourceMapping` statement put `CreateEventSourceMapping`, `GetEventSourceMapping`, `UpdateEventSourceMapping`, `DeleteEventSourceMapping`, and `ListEventSourceMappings` on one resource list: the send function ARN and `arn:aws:lambda:eu-west-2:796174527529:event-source-mapping:*`, with `lambda:FunctionArn` on all five.

That grouping does not match the authorization reference.

| Action | Resource type | Condition keys | Correction |
| --- | --- | --- | --- |
| `lambda:CreateEventSourceMapping` | none | `aws:RequestTag/${TagKey}`, `aws:TagKeys`, `lambda:FunctionArn` | Own statement, `Resource: "*"`, conditioned on the send function ARN |
| `lambda:GetEventSourceMapping` | `eventSourceMapping*` | `aws:ResourceTag/${TagKey}`, `lambda:FunctionArn` | Kept on the mapping ARN pattern with `lambda:FunctionArn` |
| `lambda:UpdateEventSourceMapping` | `eventSourceMapping*` | `aws:ResourceTag/${TagKey}`, `lambda:FunctionArn` | Same statement as Get and Delete |
| `lambda:DeleteEventSourceMapping` | `eventSourceMapping*` | `aws:ResourceTag/${TagKey}`, `lambda:FunctionArn` | Same statement as Get and Update |
| `lambda:ListEventSourceMappings` | none | none | Removed. Not granted. |

`eventSourceMapping` ARN format is `arn:${Partition}:lambda:${Region}:${Account}:event-source-mapping:${UUID}`. The mapping UUID is assigned at create time, so the resource pattern ends in `*`. That pattern is the supported resource type. It is not an account-wide Lambda wildcard, and `lambda:FunctionArn` limits it to mappings for `occasionfun-co-uk-demo-marketing-send`.

The send function ARN was removed from both mapping statements. Create has no resource type, so a function ARN does not authorize it. Get, Update, and Delete require the `eventSourceMapping` type, so a function ARN does not authorize them either.

Tag conditions were not added. `MarketingSendEventSource` in `infra/contact-api/template.yaml` sets `EventSourceArn`, `FunctionName`, `BatchSize`, `MaximumBatchingWindowInSeconds`, and `FunctionResponseTypes`. It sets no tags. `aws:RequestTag`, `aws:TagKeys`, and `aws:ResourceTag` would deny that untagged request. `lambda:FunctionArn` is the supported condition the create, read, update, and delete calls can satisfy.

`ListEventSourceMappings` has no resource type and no condition key. The only policy form is `Resource: "*"` with nothing to constrain it. That grant is withheld for review. Create, read, update, and delete of `AWS::Lambda::EventSourceMapping` use Create, Get, Update, and Delete. List is the separate list handler used for drift detection and resource import.

### Finding 2 — `logs:DescribeLogGroups` is required and cannot be resource-scoped

The three new log groups are explicit `AWS::Logs::LogGroup` resources:

- `MarketingSendLogGroup`, name `/aws/lambda/occasionfun-co-uk-demo-marketing-send`
- `MarketingScheduleLogGroup`, name `/aws/lambda/occasionfun-co-uk-demo-marketing-schedule`
- `MarketingUnsubscribeLogGroup`, name `/aws/lambda/occasionfun-co-uk-demo-marketing-unsubscribe`

Each sets `RetentionInDays: 30` and depends on the matching function through `DependsOn`. The published log-group handler schema lists `logs:DescribeLogGroups` on create, read, update, delete, and list, alongside `logs:CreateLogGroup`, `logs:PutRetentionPolicy`, and `logs:DeleteLogGroup`.

The CloudWatch Logs authorization reference gives `logs:DescribeLogGroups` no resource type and no condition key. A log-group ARN cannot scope it. The action is now its own statement, `DemoMarketingDescribeLogGroups`, with `Resource: "*"` and no other log action.

The existing log-group statement is unchanged. Its six actions stay on the three exact log-group ARNs, with no `:log-stream:` suffix and no extra log actions.

The demo execution policy already allows `logs:DescribeLogGroups` on `Resource: "*"`. Attaching this proposed statement to the same role repeats a grant the role already has. The statement is still present so this proposed document matches the handler instead of depending on a reader to notice the inline policy.

## Every change from the original proposal

The pre-correction document had 8 statements and 3,851 compact characters. The corrected document has 10 statements and 4,064 compact characters. Compact length is `JSON.stringify(value).replace(/\s/g, "").length`. Both are under the 6,144 managed-policy quota.

1. `lambda:CreateEventSourceMapping` moved to `DemoMarketingCreateEventSourceMapping`. Resource is `*`. Condition is `lambda:FunctionArn` equal to `arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-demo-marketing-send`.
2. `DemoMarketingEventSourceMapping` now allows only Get, Update, and Delete. Resource is only `arn:aws:lambda:eu-west-2:796174527529:event-source-mapping:*`. The same `lambda:FunctionArn` condition remains.
3. The send function ARN was removed from the mapping resource lists because it is the wrong resource type for all five original actions.
4. `lambda:ListEventSourceMappings` was removed and is not replaced with `Resource: "*"`.
5. `DemoMarketingDescribeLogGroups` was added as a separate statement: action `logs:DescribeLogGroups`, resource `*`.
6. No other statement changed. Tables, roles, PassRole, functions, the schedule rule, queues, and the three log-group ARNs are the same.

`iam:PassRole` remains limited to the three marketing roles `occasionfun-co-uk-demo-marketing-send`, `occasionfun-co-uk-demo-marketing-schedule`, and `occasionfun-co-uk-demo-marketing-unsubscribe`, with `iam:PassedToService` equal to `lambda.amazonaws.com`. There is no `dynamodb:DeleteTable`, no production ARN, no leads table, and no production API id.

`EMAIL_MARKETING_DEMO_RELEASE_READINESS.md` still describes the unsplit event-source statement and the earlier omission of `DescribeLogGroups`. This review replaces that policy description.

## Authorization evidence for every remaining action

### DynamoDB — `DemoMarketingCampaignTables`

Resource type `table`, ARN `arn:${Partition}:dynamodb:${Region}:${Account}:table/${TableName}`.

| Action | Resource type in the reference | Policy resource |
| --- | --- | --- |
| `dynamodb:CreateTable` | `table*` | directory and campaigns table ARNs |
| `dynamodb:DescribeTable` | `table*` | same |
| `dynamodb:DescribeContinuousBackups` | `table*` | same |
| `dynamodb:DescribeTimeToLive` | `table*` | same |
| `dynamodb:UpdateTable` | `table*` | same |
| `dynamodb:UpdateContinuousBackups` | `table*` | same |
| `dynamodb:UpdateTimeToLive` | `table*` | same |
| `dynamodb:ListTagsOfResource` | `table*` and `stream*` | table ARNs |
| `dynamodb:TagResource` | `table*` and `stream*` | table ARNs |

`dynamodb:DeleteTable` is valid on `table*` and is intentionally absent. Index ARNs are not required for these control-plane actions.

### IAM — `DemoMarketingCampaignRoles` and `DemoMarketingCampaignPassRole`

Resource type `role`, ARN `arn:${Partition}:iam::${Account}:role/${RoleNameWithPath}`.

`iam:CreateRole`, `iam:DeleteRole`, `iam:GetRole`, `iam:TagRole`, `iam:PutRolePolicy`, `iam:GetRolePolicy`, `iam:DeleteRolePolicy`, and `iam:ListRolePolicies` all require `role*`. The three role ARNs match.

`iam:PassRole` requires `role*` and supports `iam:PassedToService`. The condition is `lambda.amazonaws.com`, which matches the `sts:AssumeRole` principal on the three function roles.

### Lambda functions — `DemoMarketingCampaignFunctions`

Resource type `function`, ARN `arn:${Partition}:lambda:${Region}:${Account}:function:${FunctionName}`.

`lambda:CreateFunction`, `lambda:DeleteFunction`, `lambda:GetFunction`, `lambda:GetFunctionConfiguration`, `lambda:UpdateFunctionCode`, `lambda:UpdateFunctionConfiguration`, `lambda:GetPolicy`, `lambda:AddPermission`, `lambda:RemovePermission`, `lambda:ListTags`, `lambda:TagResource`, and `lambda:UntagResource` all support `function`. The three function ARNs match. `lambda:ListTags`, `lambda:TagResource`, and `lambda:UntagResource` also support `eventSourceMapping`; this statement does not include mapping ARNs.

### EventBridge — `DemoMarketingScheduleRule`

`MarketingScheduleRule` is an `AWS::Events::Rule` on the default bus, name `occasionfun-co-uk-demo-marketing-schedule`. Resource type `rule-on-default-event-bus`, ARN `arn:${Partition}:events:${Region}:${Account}:rule/${RuleName}`.

`events:DescribeRule`, `events:PutRule`, `events:DeleteRule`, `events:PutTargets`, `events:RemoveTargets`, `events:ListTargetsByRule`, `events:ListTagsForResource`, `events:TagResource`, and `events:UntagResource` all include that resource type. The policy ARN matches. `events:ListRules` is the action with no resource type, and it is not in the policy.

### SQS — `DemoMarketingQueues`

Resource type `queue`, ARN `arn:${Partition}:sqs:${Region}:${Account}:${QueueName}`.

`sqs:CreateQueue`, `sqs:DeleteQueue`, `sqs:GetQueueAttributes`, `sqs:SetQueueAttributes`, `sqs:GetQueueUrl`, `sqs:ListQueueTags`, `sqs:TagQueue`, and `sqs:UntagQueue` all require `queue*`. Both queue ARNs match. `sqs:ListQueues` is the action with no resource type, and it is not in the policy.

### CloudWatch Logs — `DemoMarketingCampaignLogs` and `DemoMarketingDescribeLogGroups`

Resource type `log-group`, ARN `arn:${Partition}:logs:${Region}:${Account}:log-group:${LogGroupName}`.

| Action | Resource type in the reference | Policy resource |
| --- | --- | --- |
| `logs:CreateLogGroup` | `log-group*` | three exact log-group ARNs |
| `logs:DeleteLogGroup` | `log-group*` | same |
| `logs:PutRetentionPolicy` | `log-group*` | same |
| `logs:ListTagsForResource` | `log-group` | same |
| `logs:TagResource` | `log-group` | same |
| `logs:UntagResource` | `log-group` | same |
| `logs:DescribeLogGroups` | none | `*` in its own statement |

## Unavoidable wildcards

1. `DemoMarketingCreateEventSourceMapping` uses `Resource: "*"`. Create has no resource type. `lambda:FunctionArn` is applied and equals the send function. Tag conditions were not applied because the template sends no tags.
2. `DemoMarketingDescribeLogGroups` uses `Resource: "*"`. The action has no resource type and no condition key. The log-group handler schema requires the action for the three explicit log groups. No other log action shares this statement.
3. `arn:aws:lambda:eu-west-2:796174527529:event-source-mapping:*` is the `eventSourceMapping` ARN pattern. The UUID does not exist before create. `lambda:FunctionArn` constrains Get, Update, and Delete to the send function.

`lambda:ListEventSourceMappings` is the wildcard that was not accepted. It would be account-wide and unconstrained. It is documented here and omitted from the JSON.

## Remaining deployment-time uncertainties

- The reference lists `lambda:FunctionArn` for Create, Get, Update, and Delete. This review did not observe a CloudFormation request context. If a call omits that key, the condition denies the call.
- `ListEventSourceMappings` remains ungranted. A normal create, read, update, or delete of one mapping does not need it. Drift detection, resource import, or a create handler that lists mappings first would fail. The only authorization form is an unconstrained `Resource: "*"`, and that form is waiting for review.
- The published log-group schema names `logs:TagLogGroup`, `logs:ListTagsLogGroup`, and `logs:UntagLogGroup`. This policy uses `logs:TagResource`, `logs:ListTagsForResource`, and `logs:UntagResource`, which the authorization reference allows on `log-group` and which the existing demo execution policy already uses. The three new log groups set no tags. A handler that still calls `TagLogGroup` is not covered by this statement.
- `lambda:ListTags` on an event-source-mapping ARN is not granted. The function statement's `lambda:ListTags` does not match a mapping ARN. A read handler that lists mapping tags would be denied.
- No deployment of these new resources has been executed, so these handler calls are not confirmed by an AccessDenied or a successful stack event.

## Test and validation results

`JSON.parse` of the corrected file succeeded.

| Check | Result |
| --- | --- |
| Statements | 10 |
| Compact characters | 4,064 |
| Managed-policy quota | 6,144 |
| `Resource: "*"` statements | `DemoMarketingCreateEventSourceMapping`, `DemoMarketingDescribeLogGroups` |
| `dynamodb:DeleteTable` | absent |
| `lambda:ListEventSourceMappings` | absent |
| `:log-stream:` | absent |
| Production name, leads table, production API id | absent |

`npx vitest run tests/marketing-campaigns-policy.test.ts tests/marketing-iam.test.ts tests/demo-iam-reconciliation.test.ts`

Result: 3 files passed, 11 tests passed. The campaign policy test now requires the two isolated wildcard statements, the split mapping actions, the PassRole condition, and the unchanged five-statement attached marketing policy. The other two files check the attached marketing policy and the local execution-policy baseline. They passed without edits to those policies.

## AWS operations

No AWS operations were performed. No AWS CLI command, SAM deploy, CloudFormation API call, IAM create, attach, or update, or change set was run. The attached `OccasionFunDemoMarketingPolicy` was not modified. Production configuration was not modified. Nothing was staged, committed, or pushed.

Stop here. Do not create or attach this policy until the withheld `lambda:ListEventSourceMappings` residual and the two documented `Resource: "*"` statements are accepted.
