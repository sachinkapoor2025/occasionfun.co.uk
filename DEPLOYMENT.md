# Deployment guide — OCCASIONFUN LTD

The site is a static Next.js export (`output: "export"`). The build writes `out/`.

GitHub Actions is the CI/CD path. AWS SAM / CloudFormation deploys the contact API in `eu-west-2`. AWS Amplify hosts the frontend. This repository does not deploy from the AWS console, and it does not use `sam deploy --guided` or GitHub OIDC.

Nothing in this change has been deployed. The workflows below are ready for review. Pushing `demo` or `main` is what starts them.

## What is implemented

| Workflow | File | What it does now |
| --- | --- | --- |
| CI/CD | `.github/workflows/ci-cd.yml` | Validates every pull request and push. A successful validation of a `demo` push deploys that commit and then runs smoke tests. A `main` push can deploy production only after required reviewer approval. Both jobs use `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` and keep separate targets, templates, stacks, and CloudFormation roles. |

Azure Pipelines remains CI-only. Its triggers are disabled and it does not deploy.

## CI

`.github/workflows/ci-cd.yml` is the only deployment workflow. Its `validate` job runs on:

- pull requests to `demo` and `main`
- pushes to `demo`, `main`, and `master`

It installs Node.js 24, installs the frontend and contact API dependencies, then runs frontend lint, typecheck, tests, backend typecheck, backend tests, `sam build`, `sam validate --lint`, and the static export. It does not deploy. A failed `validate` job skips `deploy-demo`, `deploy-production`, and `smoke-test`.

The static export in validation uses `NEXT_PUBLIC_SITE_URL=https://occasionfun.co.uk`. The demo deployment builds again with the demo site URL and the demo API endpoint.

Pull requests never deploy. There is no manual dispatch.

## Demo deployment

A push to `demo` runs `validate`, then `deploy-demo` for `github.sha`, then `smoke-test`. A second run for the same ref waits until the current one finishes.

Sequence:

1. `validate` checks the pushed commit. If it fails, deployment does not start.
2. Check out that same commit.
3. Require `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`.
4. Configure those credentials for `eu-west-2` and require account `796174527529`.
5. Check Amplify app `d2oib89bmco9su`, branch `demo`. If `enableAutoBuild` is already false, leave it unchanged. If it is true, list the visible jobs, wait until a running job belongs to another commit or has no full commit id, disable auto-build for that demo branch only, and read it back with `get-branch`. A job with a missing or short commit id is never treated as this commit. A failed verification stops the job before the backend and frontend run.
6. Install SAM CLI and Node.js 24, then install frontend, contact API, and admin API dependencies.
7. Build the contact bundle into `infra/contact-api/dist` and the admin bundle into `infra/admin/dist`. Copy the admin bundle to `infra/contact-api/admin-dist`. Render `template.demo.yaml` and run `sam build` on that file.
8. Create a CloudFormation change set for `occasionfun-co-uk-contact` with `sam deploy --no-execute-changeset --role-arn arn:aws:iam::796174527529:role/occasionfun-cloudformation-demo`. The script adds that role on every demo run, including when the caller omits `--role-arn`. A different role ARN is rejected before AWS is called. The parameters are `Environment=demo`, `AdminDeploymentPhase=api`, the existing SMTP secret ARN, and the current demo origin list:
   `https://occasionfun.co.uk`, `https://www.occasionfun.co.uk`, `https://d2oib89bmco9su.amplifyapp.com`, `https://demo.d2oib89bmco9su.amplifyapp.com`.
9. Write the aggregated change set, including later pages, to a `.json` file and pass that path to `scripts/assert-safe-change-set.mjs`. The checker reads that file. It stops when the file is missing, unreadable, invalid JSON, or has no `Changes` array. An empty `Changes` array is refused. The job deletes the change set and stops when a contact resource would be added, removed, replaced, or conditionally replaced, or when any other addition is not on the demo admin allowlist. Protected contact resources include `LeadsTable`, `ContactFunction`, `ContactRetryFunction`, `ContactHttpApi`, `ContactLogGroup`, and `ContactRetryLogGroup`. A Demo update may modify `MarketingMailInvokePermission` and `MarketingSchedulePermission` when the action is `Modify`, the type is `AWS::Lambda::Permission`, and CloudFormation reports `Replacement: Conditional`. That exception requires `environment` to be `demo`. It is refused when the same change set removes `MarketingMailFunction`, `AdminApiRole`, `MarketingScheduleFunction`, or `MarketingScheduleRule`, or reports `Replacement` `True` or `Conditional` for any of those four. Every other conditional replacement stays rejected, including production and every other Lambda permission. The deployment script still creates the change set with `--no-execute-changeset` and executes it only after that check.
10. Execute the change set only after that check, then wait for the stack update. SAM's `No changes to deploy` message is the only successful path that skips execution.
11. Require the existing physical names and the endpoint `https://0e6zpkvbkj.execute-api.eu-west-2.amazonaws.com/contact`.
12. Build the frontend with that endpoint and `NEXT_PUBLIC_SITE_URL=https://demo.d2oib89bmco9su.amplifyapp.com`.
13. Publish one Amplify `RELEASE` for the full 40-character GitHub SHA. The step refuses to start unless auto-build is still false. It adopts an existing job for that exact SHA when one is already running or has succeeded. A missing job status, a missing commit id, or a commit id that is not exactly this SHA fails the step. After success, this commit must be the latest successful job. If another commit is the latest deployment, the step fails and does not start a second release.
14. After `deploy-demo` succeeds, `smoke-test` checks the demo site. That job has no AWS credentials. It does not run for a pull request or for a production deployment.

The demo stack is not created when it is missing. The workflow does not create or update the SMTP secret. Lambda artifacts go to the SAM CLI managed bucket, and the job stops if that bucket is one of the website buckets.

Every demo change set is created with execution role `arn:aws:iam::796174527529:role/occasionfun-cloudformation-demo`. This repository does not create that role. Its inline policy document is `infra/iam/occasionfun-cloudformation-demo-execution-policy.json`. Analytics table permissions are the separate customer-managed policy `infra/iam/occasionfun-cloudformation-demo-analytics-tables-policy.json`, intended for attachment to that same role. The deploy script does not apply or attach either policy. After CloudFormation associates the role with `occasionfun-co-uk-contact`, later updates of that stack keep using it. Production passes `arn:aws:iam::796174527529:role/occasionfun-cloudformation-production` and rejects the demo role before AWS is called. The stack name, API `0e6zpkvbkj`, table `occasionfun-co-uk-leads`, endpoint, SMTP secret, and existing physical names stay the same. Contact removals and replacements are still rejected before the change set is executed. An update may add only the explicit demo admin logical IDs.

Every Demo deployment must pass `AdminDeploymentPhase=api` explicitly on stack `occasionfun-co-uk-contact`. The automated job does. `scripts/assert-deploy-config.mjs` rejects a missing phase, `none`, `identity`, and any other value before AWS is called. `api` keeps the existing pool, client, group, and admin API. Those resources are conditional. The pool, client, and group use `DeletionPolicy: Delete` and `UpdateReplacePolicy: Retain`, so a deployment that removed them would delete them. Do not pass these Demo parameters to `occasionfun-co-uk-prod-contact`. Production must not pass `AdminDeploymentPhase`.

Write `demo-api-parameters.yaml` with the Demo parameters:

```yaml
Environment: demo
SmtpSecretArn: arn:aws:secretsmanager:eu-west-2:796174527529:secret:occasionfun-co-uk/contact/smtp-32Px2G
AllowedOrigins: "https://occasionfun.co.uk,https://www.occasionfun.co.uk,https://d2oib89bmco9su.amplifyapp.com,https://demo.d2oib89bmco9su.amplifyapp.com"
AdminDeploymentPhase: api
AnalyticsDeployment: enabled
```

Build before creating the change set:

```bash
npm run build --prefix infra/contact-api
npm run build --prefix infra/admin
node scripts/stage-admin-bundle.mjs
node scripts/render-contact-template.mjs --environment demo --output infra/contact-api/template.demo.yaml
sam build --template template.demo.yaml
```

Run the last command in `infra/contact-api`. The manual Demo command uses that parameter file, stack `occasionfun-co-uk-contact`, and role `occasionfun-cloudformation-demo`. The script selects that role for Demo and rejects a different role before AWS is called.

```bash
bash scripts/deploy-contact-stack.sh \
  --environment demo \
  --stack-name occasionfun-co-uk-contact \
  --parameters-file demo-api-parameters.yaml \
  --allow-create false \
  --no-execute \
  --expected-table occasionfun-co-uk-leads \
  --expected-contact-function occasionfun-co-uk-contact \
  --expected-retry-function occasionfun-co-uk-contact-retry \
  --expected-contact-log-group /aws/lambda/occasionfun-co-uk-contact \
  --expected-retry-log-group /aws/lambda/occasionfun-co-uk-contact-retry \
  --expected-api-id 0e6zpkvbkj \
  --expected-endpoint https://0e6zpkvbkj.execute-api.eu-west-2.amazonaws.com/contact
```

`--no-execute` creates the change set with `sam deploy --no-execute-changeset`, writes it for `scripts/assert-safe-change-set.mjs`, and stops when the check passes. It does not call `execute-change-set`. If the guard fails, the script deletes the unexecuted change set. `No changes to deploy` is the only successful result that leaves no change set. Do not execute a change set whose `AdminUserPool` replacement is `True` or `Conditional`; the guard rejects that change set. The automated Demo job does not pass `--no-execute`, so a change set that passes the guard is executed by that job.

On Windows, PowerShell does not provide WSL `/bin/bash`. Use `scripts/deploy-contact-stack-windows.mjs` after the same build. It is a Node runner, so it does not need Bash or WSL. `--no-execute` is mandatory. The file contains `--no-execute-changeset` and has no `execute-change-set` call. It uses the AWS CLI credential chain and still requires account `796174527529` in `eu-west-2`. It does not read or set access keys. The Bash script remains the CI path, because that job injects static keys and executes a change set that has passed the guard. Pass the same arguments as the Bash command, plus `--expected-report-sha256` with the SHA-256 of `infra/contact-api/analytics-report-dist/report.js`. The parameter file must include `AnalyticsDeployment: enabled`. `--check-only` validates the arguments and the parameter file and does not call AWS. A safety-check failure still deletes the unexecuted change set.

Executing a reviewed change set is a separate command. The command above does not run it:

```bash
aws cloudformation execute-change-set --change-set-name CHANGE_SET_ARN --region eu-west-2
aws cloudformation wait stack-update-complete --stack-name occasionfun-co-uk-contact --region eu-west-2
```

The `occasionfun-cloudformation-demo` inline policy document is `infra/iam/occasionfun-cloudformation-demo-execution-policy.json`. The analytics table policy is `infra/iam/occasionfun-cloudformation-demo-analytics-tables-policy.json`. The chatbot deployment policy is `infra/iam/occasionfun-cloudformation-demo-chat-execution-policy.json`. The deploy script does not apply or attach any of these documents. Do not substitute `occasionfun-cloudformation-production`.

Applying these documents is a separate manual step. Replace the existing inline policy `OccasionFunCloudFormationDemoExecutionPolicy`; do not add a second inline policy. Create the customer-managed policy `OccasionFunDemoAnalyticsTablesPolicy` and attach it to `occasionfun-cloudformation-demo`. Do not attach it to `occasionfun-cloudformation-production`.

`infra/iam/occasionfun-cloudformation-demo-chat-execution-policy.json` is a customer-managed IAM policy, not an inline policy. Its policy name is `OccasionFunCloudFormationDemoChatExecutionPolicy`. It lets the Demo CloudFormation role create and manage only the chatbot email queue, the chatbot dead-letter queue, the two named chatbot EventBridge schedules, and the chat email event-source mapping. Attach it exclusively to `occasionfun-cloudformation-demo`. Do not attach it with `put-role-policy`. Do not add it as another inline policy. The role inline quota is 10,240 characters for all inline policies combined. This inline document is 10,195 characters and the chatbot document is 1,431 characters, so attaching both inline would be 11,626 characters and would be rejected.

Replace the inline policy first. That replacement adds the `events:DeleteRule` exception for `occasionfun-co-uk-chat-idle` and `occasionfun-co-uk-chat-dispatch`. Create and attach the customer-managed chatbot policy only after that replacement. Until the inline policy is replaced, its existing deny still blocks `events:DeleteRule` on those two rules. Do not attach `OccasionFunCloudFormationDemoChatExecutionPolicy` to `occasionfun-cloudformation-production` or to any other role.

`aws iam create-policy` returns the policy ARN. This repository does not record an ARN for the chatbot policy, because the policy has not been created. Pass the ARN from that response to `attach-role-policy`. Do not invent an ARN.

```bash
aws iam put-role-policy --role-name occasionfun-cloudformation-demo --policy-name OccasionFunCloudFormationDemoExecutionPolicy --policy-document file://infra/iam/occasionfun-cloudformation-demo-execution-policy.json
aws iam create-policy --policy-name OccasionFunDemoAnalyticsTablesPolicy --policy-document file://infra/iam/occasionfun-cloudformation-demo-analytics-tables-policy.json
aws iam attach-role-policy --role-name occasionfun-cloudformation-demo --policy-arn arn:aws:iam::796174527529:policy/OccasionFunDemoAnalyticsTablesPolicy
aws iam create-policy --policy-name OccasionFunCloudFormationDemoChatExecutionPolicy --policy-document file://infra/iam/occasionfun-cloudformation-demo-chat-execution-policy.json
aws iam attach-role-policy --role-name occasionfun-cloudformation-demo --policy-arn POLICY_ARN_RETURNED_BY_CREATE_POLICY
```

Do not run the analytics `create-policy` command again when `OccasionFunDemoAnalyticsTablesPolicy` already exists. The chatbot `create-policy` command is the new step.

Verify the Demo role after those commands, and do not change the production role while checking it:

- `aws iam list-role-policies --role-name occasionfun-cloudformation-demo` returns only `OccasionFunCloudFormationDemoExecutionPolicy`.
- `aws iam get-role-policy --role-name occasionfun-cloudformation-demo --policy-name OccasionFunCloudFormationDemoExecutionPolicy` returns one inline document. Its whitespace-excluded size is 10,195 characters, within the 10,240-character role aggregate.
- `aws iam list-attached-role-policies --role-name occasionfun-cloudformation-demo` includes `OccasionFunCloudFormationDemoChatExecutionPolicy`.
- `aws iam get-policy` for the ARN returned by `create-policy` shows that customer-managed policy. Its whitespace-excluded size is 1,431 characters, within the 6,144-character managed-policy quota.
- `aws iam list-attached-role-policies --role-name occasionfun-cloudformation-production` does not include `OccasionFunCloudFormationDemoChatExecutionPolicy`.
- `aws iam get-role --role-name occasionfun-cloudformation-demo` still shows no permissions boundary.

The inline document omits statement IDs so that it remains under the 10,240-character role inline quota. Statement IDs do not change authorization. Each customer-managed policy must stay within the 6,144-character managed-policy quota.

The chatbot permissions added to the inline policy are limited to the three chatbot roles, functions, and log groups. `iam:PassRole` includes `occasionfun-co-uk-chat-idle`, `occasionfun-co-uk-chat-dispatch`, and `occasionfun-co-uk-chat-email` only when the role is passed to `lambda.amazonaws.com`. Those ARNs were added to the existing PassRole statement, which still lists the previously approved admin and analytics roles. Lambda lifecycle actions for the chatbot name only `occasionfun-co-uk-chat-idle`, `occasionfun-co-uk-chat-dispatch`, and `occasionfun-co-uk-chat-email`. Log-group actions name only `/aws/lambda/occasionfun-co-uk-chat-idle`, `/aws/lambda/occasionfun-co-uk-chat-dispatch`, and `/aws/lambda/occasionfun-co-uk-chat-email`, including their `:*` streams. The managed policy allows SQS actions only on `occasionfun-co-uk-chat-email` and `occasionfun-co-uk-chat-email-dlq`, and EventBridge actions only on rules `occasionfun-co-uk-chat-idle` and `occasionfun-co-uk-chat-dispatch`. No statement grants `iam:TagRole` for those chatbot roles. The template does not tag them. No chatbot statement names a production resource.

`lambda:CreateEventSourceMapping` is allowed on resource `*` only when `lambda:FunctionArn` is `arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-chat-email`. Get, update, and delete stay on `arn:aws:lambda:eu-west-2:796174527529:event-source-mapping:*` with that same function condition. IAM does not authorize create against the event-source-mapping resource type.

The inline policy denies `apigateway:DELETE` on `arn:aws:apigateway:eu-west-2::/apis/0e6zpkvbkj` and on `arn:aws:apigateway:eu-west-2::/apis/0e6zpkvbkj/*`. An HTTP API route ARN uses the generated route ID, not the route path: `arn:aws:apigateway:eu-west-2::/apis/0e6zpkvbkj/routes/l2p9dfd` is `POST /contact`, and its integration is `arn:aws:apigateway:eu-west-2::/apis/0e6zpkvbkj/integrations/zd8biu4`. API Gateway assigns a new route ID and integration ID only when it creates each chatbot route. `DeleteRoute` has no condition key for the route path. `DeleteIntegration` can see resource tags, but this role can already tag API Gateway resources, so a tag exception could be added to the contact route and is not a safe distinction. An allow on `routes/*` or `integrations/*` would also allow deletion of every other route and integration, including `POST /contact` unless a second deny listed that exact ID, and it would be wildcard deletion across those collections. The deny is unchanged. Contact route `l2p9dfd`, integration `zd8biu4`, the API itself, and its stages remain denied. A chatbot route cannot yet be named separately, so deletion of that future route remains denied as well. After a deploy has created the chatbot routes, a later reviewed change can name those exact route and integration ARNs. Until then, do not remove the `0e6zpkvbkj/*` deny, and do not delete `POST /contact` to unblock a rollback.

### Amplify auto-build

The current demo branch configuration is app `d2oib89bmco9su`, branch `demo`, with automatic builds enabled. A push to `demo` therefore starts an Amplify webhook build as well as this workflow. The production branch is not changed. Production hosting remains disabled.

The authorized demo deployment workflow turns `enableAutoBuild` off for `demo` only. That is the transition to GitHub Actions as the only publisher:

- A later push does not start an Amplify build by itself. The site changes only when this workflow reaches the release step.
- If validation fails, auto-build is left unchanged and deployment does not start.
- If the auto-build check fails, the backend and frontend steps in that job do not start, and automatic builds stay on.
- If the workflow fails after disabling automatic builds, the previous Amplify deployment stays in place until a later run publishes a release. The Amplify console will not rebuild that push on its own.
- `amplify.yml` still builds the frontend inside the `RELEASE` job started by GitHub Actions.
- `aws amplify start-job --job-type RELEASE` continues to work. This workflow uses it only after auto-build reads back as disabled.
- Re-enabling automatic builds is a separate Amplify change. This workflow does not turn the setting back on.
- The `main` branch, if added later, keeps its own setting. This step never calls `update-branch` for it.

A webhook Amplify accepted before `get-branch` showed `enableAutoBuild: false` can still finish. The workflow waits for a build it can see. If that build becomes the latest successful deployment, the release step fails. A job that appears only after the workflow has exited is outside what that run can prove.

## Production deployment

A pull request into `main` runs `validate` only. After that pull request is merged, the push to `main` runs `validate` again. `deploy-production` stays skipped until `PRODUCTION_DEPLOYMENTS_ENABLED` is `true`. When it runs, it authenticates with the existing repository secrets `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`, the same secrets `deploy-demo` uses.

Backend deployment starts only when all of these are true:

1. The commit was pushed to `main` and `validate` succeeded.
2. Repository variable `PRODUCTION_DEPLOYMENTS_ENABLED` is `true`.
3. The job is attached to the GitHub Environment named `production`, and that environment has a required-reviewer protection rule. The workflow reads the environment and stops if the rule is missing.
4. `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` are set. Production has no separate credential check.

Those steps are not a substitute for configuring the environment. Create the environment and its reviewers before setting the variable. A missing environment does not approve a deployment: the reviewer check fails before AWS credentials are configured.

Demo and production use those credentials and retain separate deployment targets, templates, stacks, and CloudFormation execution-role configuration. Demo builds `template.demo.yaml`, deploys stack `occasionfun-co-uk-contact`, and passes execution role `arn:aws:iam::796174527529:role/occasionfun-cloudformation-demo`. Production builds `template.production.yaml`, deploys stack `occasionfun-co-uk-prod-contact`, and passes execution role `arn:aws:iam::796174527529:role/occasionfun-cloudformation-production`. A production run that supplies the demo role, or any other role, stops before AWS is called. The production role must already exist. This repository does not create it. Its trust policy allows only `cloudformation.amazonaws.com` to assume it. `occasionfun-github-deploy` may pass only that role to CloudFormation, and the production `CreateChangeSet` call must name it.

The production stack is `occasionfun-co-uk-prod-contact`. Its parameters are `Environment=prod`, the same SMTP secret ARN, and only:

- `https://occasionfun.co.uk`
- `https://www.occasionfun.co.uk`

Do not pass `AdminDeploymentPhase`. `scripts/assert-deploy-config.mjs` rejects any value of that parameter for Production. Production rendering removes the Demo admin resources, and the production job exits if `AdminUserPool:` remains in the built template.

The production names are `occasionfun-co-uk-prod-contact`, `occasionfun-co-uk-prod-contact-retry`, and `occasionfun-co-uk-prod-leads`, with the existing API `k20xd6a2pd` and the existing leads table `occasionfun-co-uk-prod-leads`. `template.yaml` keeps the existing demo names as literals, including `occasionfun-co-uk-contact-retry`. The validate job renders `template.demo.yaml` and `template.production.yaml` and uploads those files. The demo job downloads `template.demo.yaml` and does not render again. The production job downloads `template.production.yaml` and does not render again. Neither template uses a condition for a table name, log group name, or Lambda function name, and neither sets `SourceAccount`. The demo retry rule does not set `Name`, because the existing demo rule already has a generated name. Production rendering sets `Name` to `occasionfun-co-uk-prod-contact-retry`. CloudFormation otherwise shortens the generated rule name below `occasionfun-co-uk-prod-contact-`, which the production execution role is not allowed to describe.

Neither application stack declares `ContactRetryFunctionRetrySchedulePermission`. Demo keeps that statement in `occasionfun-co-uk-contact-retry-permission`, described by `infra/contact-api/demo-retry-permission.yaml`. Production keeps it in `occasionfun-co-uk-prod-contact-retry-permission`, described by `infra/contact-api/prod-retry-permission.yaml`. Both templates set `DeletionPolicy: Retain` and `UpdateReplacePolicy: Retain`. CI validates both files and does not import or deploy them. The production import is complete. The demo import change set remains unexecuted. The change-set guard is the same for both application stacks. The contact endpoint must stay `https://k20xd6a2pd.execute-api.eu-west-2.amazonaws.com/contact`.

The production contact job passes `--allow-create false`. A missing `occasionfun-co-uk-prod-contact` stack stops the job and does not create a replacement. Before a change set is created, the job requires API `k20xd6a2pd`, that contact endpoint, table `occasionfun-co-uk-prod-leads`, and the existing contact and retry function names. The platform stack `occasionfun-co-uk-prod-platform` may still be created once. An existing contact stack is updated and is never deleted or recreated. Demo still refuses to create a missing stack. Access denied, invalid credentials, network errors, throttling, and any other describe error stop the job.

### Production frontend

The GitHub production job does not publish the site. Amplify app `d2oib89bmco9su` builds the connected branch from `amplify.yml`. The `main` branch exists and auto-build is enabled. The `demo` branch remains the demo frontend.

`amplify.yml` installs Node.js 24 before `npm ci`. The frontend does not read Amplify SSM parameters, so the build does not need those secrets.

`scripts/amplify-public-env.mjs` chooses the public contact URL:

- `demo` uses `https://0e6zpkvbkj.execute-api.eu-west-2.amazonaws.com/contact` when its variable is empty, and fails if a `NEXT_PUBLIC_` value contains the production API id `k20xd6a2pd`.
- `main` and `master` use `https://k20xd6a2pd.execute-api.eu-west-2.amazonaws.com/contact` when their variable is empty. Any other contact URL fails the build. A value containing the demo API id `0e6zpkvbkj` fails the build. The site URL defaults to `https://occasionfun.co.uk`.
- The generated file contains only `NEXT_PUBLIC_` values. AWS credentials and the SMTP secret are not written into it.

Amplify branch variables override an app-level variable with the same name. The app-level map is empty, so it cannot inject the demo API. The `main` branch variable is `https://k20xd6a2pd.execute-api.eu-west-2.amazonaws.com/contact`. The `demo` branch variable is `https://0e6zpkvbkj.execute-api.eu-west-2.amazonaws.com/contact`. Custom domains are not changed by this build.

## GitHub configuration

Repository secrets, already expected:

| Secret | Use |
| --- | --- |
| `AWS_ACCESS_KEY_ID` | Existing key for IAM user `occasionfun-github-deploy`. Used by `deploy-demo` and `deploy-production`. |
| `AWS_SECRET_ACCESS_KEY` | Matching secret key. Used by both jobs. |

The identity policy for that user is the customer-managed policy `OccasionFunGitHubDemoDeploymentPolicy`. Its source of truth is `infra/iam/occasionfun-github-demo-deployment-policy.json`. Workflows and deploy scripts do not create or update it. It allows `lambda:GetPolicy` only on `occasionfun-co-uk-chat-idle` and `occasionfun-co-uk-chat-dispatch`, and `events:DescribeRule` only on the rules with those names. It keeps the Demo Amplify allow for `branches/demo` and `branches/demo/jobs/*`.

The production platform needs `OccasionFunGitHubProductionPlatformPolicy`, from `infra/iam/occasionfun-github-production-platform-policy.json`, on the same deployment user. Workflows and deploy scripts do not create or attach it. It allows change sets only on `occasionfun-co-uk-prod-platform` when the execution role is `occasionfun-cloudformation-production-platform`. It has no Amplify permissions. It does not grant `dynamodb:*`, `lambda:*`, `apigateway:*`, or `cognito-idp:*`.

Production Amplify publishing uses the same `occasionfun-github-deploy` credentials. `OccasionFunGitHubAmplifyBranchPolicy`, from `infra/iam/occasionfun-github-amplify-branch-policy.json`, allows `GetBranch`, `UpdateBranch`, `ListJobs`, `GetJob`, and `StartJob` on `branches/main` and `branches/main/jobs/*`. It denies `UpdateBranch` and `StartJob` outside `demo`, `demo/*`, `main`, and `main/jobs/*`, and denies `CreateBranch`, `DeleteBranch`, `CreateApp`, and `DeleteApp` outside `demo` and `demo/*`. The hold and publish jobs use `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`.

That execution role is not created by the workflow. Attach both `infra/iam/occasionfun-production-platform-execution-policy.json` and `infra/iam/occasionfun-production-platform-data-policy.json` to it. The data policy covers the new tables, queues, log groups, rules, and HTTP APIs. It does not include `occasionfun-co-uk-prod-leads`.

The workflows do not print those values. Do not create an OIDC role for this path.

Repository variable, not set by this repository:

| Variable | Value when production backend deploys are allowed |
| --- | --- |
| `PRODUCTION_DEPLOYMENTS_ENABLED` | `true` |

GitHub Environment, created in the repository settings:

| Environment | Protection |
| --- | --- |
| `production` | Required reviewers. Add this before setting the variable above. |

Region for every AWS step: `eu-west-2`.

## Resource separation

| | Demo | Production |
| --- | --- | --- |
| AWS credentials | `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | The same secrets |
| Template | `template.demo.yaml` | `template.production.yaml` |
| Stack | `occasionfun-co-uk-contact` | `occasionfun-co-uk-prod-contact` |
| CloudFormation role | `occasionfun-cloudformation-demo` | `occasionfun-cloudformation-production` |
| API | `0e6zpkvbkj` | `k20xd6a2pd` |
| Contact Lambda | `occasionfun-co-uk-contact` | `occasionfun-co-uk-prod-contact` |
| Retry Lambda | `occasionfun-co-uk-contact-retry` | `occasionfun-co-uk-prod-contact-retry` |
| DynamoDB | `occasionfun-co-uk-leads` | `occasionfun-co-uk-prod-leads` |
| SMTP secret | `occasionfun-co-uk/contact/smtp` | The same secret |
| Subject prefix | `[DEMO]` | `[PROD]` |
| Admin deployment phase | `api`, required | Must not be passed |
| Website | `https://demo.d2oib89bmco9su.amplifyapp.com` | `https://occasionfun.co.uk` after DNS is approved |

## Smoke tests

`smoke-test` runs after a successful `deploy-demo` job. It does not receive AWS credentials. A failed check fails that job after the deployment job has already finished. Production does not run this demo check.

The checks are a GET of the demo site, an OPTIONS preflight from the demo origin, and a POST of `{}`. They expect a client error for the POST. They do not submit a valid enquiry and they do not send email. A response or page that contains an access key, the SMTP secret id, or a private key fails the job. The check prints status codes only.

Locally, the same script calls the live demo site:

```bash
node scripts/smoke-demo.mjs
```

`production-smoke` runs after a successful production publish. It checks the public site, an empty contact POST, an empty chat start, and an empty chat completion. Those calls must be rejected and must not save a lead, open a conversation, or send mail. Unauthenticated admin, marketing settings, and marketing workspace requests must return HTTP 401. An invalid analytics body must be rejected, and country measurement must answer that it is disabled. A GET of an unused unsubscribe token must return the invalid-link page. The job has no Cognito token, so an authenticated non-admin HTTP 403 check stays manual. It does not send marketing email.

The safety rules themselves are covered by `npm test` without calling AWS.

## Inspecting a failed deployment

1. Open the failed Actions run of `CI/CD`. Validation failures stay in `validate`. Demo deployment failures stay in `deploy-demo`. Production stays skipped until it is separately authorized.
2. If the log says the change set was not executed, CloudFormation did not apply it. The resource lines name the logical id, action, and replacement flag. Fix the template or parameters before running the job again. Do not execute that change set from the console.
3. A missing AWS secret fails before `aws` is called.
4. An account or region mismatch fails before the change set is created.
5. A demo endpoint other than `https://0e6zpkvbkj.execute-api.eu-west-2.amazonaws.com/contact` fails the job after the stack operation.
6. Amplify failures leave the API update in place and fail the workflow. If the log says auto-build is disabled and no release was started, re-run after the older build finishes. If another commit is the latest deployment, the release was not accepted. The Amplify console for app `d2oib89bmco9su`, branch `demo`, shows the build log. These workflow logs do not download Amplify log streams.
7. A `main` push with production still blocked skips `deploy-production` and does not call AWS. A production run that stops on the reviewer check has not configured AWS credentials. After that check, production uses `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`.

## Local build

```bash
npm ci
npm ci --prefix infra/contact-api
NEXT_PUBLIC_SITE_URL=https://occasionfun.co.uk npm run build
```

For a demo-equivalent frontend build, set `NEXT_PUBLIC_SITE_URL` to `https://demo.d2oib89bmco9su.amplifyapp.com` and `NEXT_PUBLIC_CONTACT_ENDPOINT` to the demo API above.

## Contact form

There is no server `/api/contact` on the static export. The form reads `NEXT_PUBLIC_CONTACT_ENDPOINT` at build time. The URL is not hardcoded in the application source. If that variable is missing, the form shows a configuration error and does not submit the enquiry.

The form shows the received-success message only when the API responds that the lead was saved and `notification` is `sent`. A saved enquiry whose notification is still `pending` or `sending`, including HTTP 202, stays on the delayed-delivery message.

## Legacy website records

These records describe an older S3 website path. They are not the deployment path.

| Resource | Value |
| --- | --- |
| Region | `eu-west-2` (London) |
| Apex bucket | `occasionfun.co.uk` |
| WWW bucket | `www.occasionfun.co.uk` (redirects to apex) |
| Website endpoint | `http://occasionfun.co.uk.s3-website.eu-west-2.amazonaws.com` |
| Route 53 zone | `occasionfun.co.uk` (`Z01121381OR3CHAAZGTH7`) |

S3 website endpoints serve HTTP only. Do not attach `occasionfun.co.uk` to Amplify until the production deployment is authorized.
