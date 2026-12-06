#!/usr/bin/env bash
# Create a CloudFormation change set, inspect the aggregated JSON, then execute it.
# --no-execute stops after a change set passes the safety check and does not execute it.
# "No changes to deploy" is the only successful no-op. An empty Changes array is refused.
# This script does not update Secrets Manager and does not use a guided deployment.
set -euo pipefail
export MSYS_NO_PATHCONV=1
export MSYS2_ARG_CONV_EXCL="*"

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PARAMETER_TEMP_FILES=()

cleanup_parameter_files() {
  local file
  [ "${#PARAMETER_TEMP_FILES[@]}" -eq 0 ] && return 0
  for file in "${PARAMETER_TEMP_FILES[@]}"; do
    rm -f -- "$file"
  done
}
trap cleanup_parameter_files EXIT

run_node() {
  local script="$1"
  shift
  if command -v cygpath >/dev/null 2>&1; then
    script="$(cygpath -m "$script")"
  fi
  MSYS_NO_PATHCONV=1 node "$script" "$@"
}
ENVIRONMENT=""
STACK_NAME=""
PARAMETERS_FILE=""
ALLOW_CREATE=""
EXPECTED_TABLE=""
EXPECTED_CONTACT_FUNCTION=""
EXPECTED_RETRY_FUNCTION=""
EXPECTED_CONTACT_LOG_GROUP=""
EXPECTED_RETRY_LOG_GROUP=""
EXPECTED_API_ID=""
EXPECTED_ENDPOINT=""
CHECK_ONLY="false"
NO_EXECUTE="false"
REQUESTED_ROLE_ARN=""
ROLE_ARN=""
DEMO_CLOUDFORMATION_ROLE_ARN="arn:aws:iam::796174527529:role/occasionfun-cloudformation-demo"
PRODUCTION_CLOUDFORMATION_ROLE_ARN="arn:aws:iam::796174527529:role/occasionfun-cloudformation-production"
PLATFORM_CLOUDFORMATION_ROLE_ARN="arn:aws:iam::796174527529:role/occasionfun-cloudformation-production-platform"

retain_platform_stack_policy() {
  aws cloudformation set-stack-policy \
    --stack-name "$STACK_NAME" \
    --stack-policy-body "file://${ROOT}/infra/iam/occasionfun-prod-platform-stack-policy.json" \
    --region "$AWS_REGION"
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --environment) ENVIRONMENT="$2"; shift 2 ;;
    --stack-name) STACK_NAME="$2"; shift 2 ;;
    --parameters-file) PARAMETERS_FILE="$2"; shift 2 ;;
    --allow-create) ALLOW_CREATE="$2"; shift 2 ;;
    --expected-table) EXPECTED_TABLE="$2"; shift 2 ;;
    --expected-contact-function) EXPECTED_CONTACT_FUNCTION="$2"; shift 2 ;;
    --expected-retry-function) EXPECTED_RETRY_FUNCTION="$2"; shift 2 ;;
    --expected-contact-log-group) EXPECTED_CONTACT_LOG_GROUP="$2"; shift 2 ;;
    --expected-retry-log-group) EXPECTED_RETRY_LOG_GROUP="$2"; shift 2 ;;
    --expected-api-id) EXPECTED_API_ID="$2"; shift 2 ;;
    --expected-endpoint) EXPECTED_ENDPOINT="$2"; shift 2 ;;
    --role-arn) REQUESTED_ROLE_ARN="$2"; shift 2 ;;
    --check-only) CHECK_ONLY="true"; shift ;;
    --no-execute) NO_EXECUTE="true"; shift ;;
    *)
      echo "Unknown argument: $1"
      exit 1
      ;;
  esac
done

if [ "$ENVIRONMENT" = "demo" ]; then
  if [ -n "$REQUESTED_ROLE_ARN" ] && [ "$REQUESTED_ROLE_ARN" != "$DEMO_CLOUDFORMATION_ROLE_ARN" ]; then
    echo "Demo deployment rejected a different CloudFormation execution role."
    echo "Expected: $DEMO_CLOUDFORMATION_ROLE_ARN"
    exit 1
  fi
  ROLE_ARN="$DEMO_CLOUDFORMATION_ROLE_ARN"
  echo "Demo change sets use CloudFormation role ${ROLE_ARN}."
elif [ "$ENVIRONMENT" = "prod" ]; then
  if [ "$REQUESTED_ROLE_ARN" = "$DEMO_CLOUDFORMATION_ROLE_ARN" ]; then
    echo "Production cannot use the demo CloudFormation execution role."
    exit 1
  fi
  if [ -n "$REQUESTED_ROLE_ARN" ] && [ "$REQUESTED_ROLE_ARN" != "$PRODUCTION_CLOUDFORMATION_ROLE_ARN" ]; then
    echo "Production deployment rejected a different CloudFormation execution role."
    echo "Expected: $PRODUCTION_CLOUDFORMATION_ROLE_ARN"
    exit 1
  fi
  ROLE_ARN="$PRODUCTION_CLOUDFORMATION_ROLE_ARN"
  echo "Production change sets use CloudFormation role ${ROLE_ARN}."
elif [ "$ENVIRONMENT" = "platform" ]; then
  if [ "$REQUESTED_ROLE_ARN" = "$DEMO_CLOUDFORMATION_ROLE_ARN" ] || [ "$REQUESTED_ROLE_ARN" = "$PRODUCTION_CLOUDFORMATION_ROLE_ARN" ]; then
    echo "Platform deployment cannot use the contact CloudFormation execution role."
    exit 1
  fi
  if [ -n "$REQUESTED_ROLE_ARN" ] && [ "$REQUESTED_ROLE_ARN" != "$PLATFORM_CLOUDFORMATION_ROLE_ARN" ]; then
    echo "Platform deployment rejected a different CloudFormation execution role."
    echo "Expected: $PLATFORM_CLOUDFORMATION_ROLE_ARN"
    exit 1
  fi
  ROLE_ARN="$PLATFORM_CLOUDFORMATION_ROLE_ARN"
  echo "Platform change sets use CloudFormation role ${ROLE_ARN}."
fi

export AWS_REGION="eu-west-2"
export AWS_DEFAULT_REGION="eu-west-2"

if [ "$CHECK_ONLY" = "true" ]; then
  account="796174527529"
else
  if [ -z "${AWS_ACCESS_KEY_ID:-}" ] || [ -z "${AWS_SECRET_ACCESS_KEY:-}" ]; then
    echo "AWS credentials are unavailable."
    exit 1
  fi
  account="$(aws sts get-caller-identity --query Account --output text)"
fi

config_args=(
  --environment "$ENVIRONMENT"
  --stack-name "$STACK_NAME"
  --parameters-file "$PARAMETERS_FILE"
  --allow-create "$ALLOW_CREATE"
  --account-id "$account"
  --region "$AWS_REGION"
  --expected-table "$EXPECTED_TABLE"
  --expected-contact-function "$EXPECTED_CONTACT_FUNCTION"
  --expected-retry-function "$EXPECTED_RETRY_FUNCTION"
  --expected-contact-log-group "$EXPECTED_CONTACT_LOG_GROUP"
  --expected-retry-log-group "$EXPECTED_RETRY_LOG_GROUP"
)
if [ -n "$EXPECTED_API_ID" ]; then
  config_args+=(--expected-api-id "$EXPECTED_API_ID")
fi
if [ -n "$EXPECTED_ENDPOINT" ]; then
  config_args+=(--expected-endpoint "$EXPECTED_ENDPOINT")
fi
run_node "$ROOT/scripts/assert-deploy-config.mjs" "${config_args[@]}"
echo "AWS account matches."

if [ "$CHECK_ONLY" = "true" ]; then
  echo "Configuration check only. No change set was created."
  exit 0
fi

physical_id() {
  aws cloudformation describe-stack-resource \
    --stack-name "$STACK_NAME" \
    --logical-resource-id "$1" \
    --region "$AWS_REGION" \
    --query StackResourceDetail.PhysicalResourceId \
    --output text
}

require_physical() {
  local actual
  actual="$(physical_id "$1")"
  if [ "$actual" != "$2" ]; then
    echo "Resource $1 does not have the expected physical name."
    echo "Expected: $2"
    echo "Actual: $actual"
    exit 1
  fi
}

read_stack_description() {
  aws cloudformation describe-stacks \
    --stack-name "$STACK_NAME" \
    --region "$AWS_REGION" \
    --output json \
    --query "Stacks[0].{StackId:StackId,StackStatus:StackStatus,EnableTerminationProtection:EnableTerminationProtection}"
}

protection_decision() {
  run_node "$ROOT/scripts/assess-stack-protection.mjs" \
    --account-id 796174527529 \
    --region "$AWS_REGION" \
    --stack-name "$STACK_NAME" \
    --elapsed "$2" \
    --limit "$3" \
    --description "$1"
}

require_termination_protection() {
  local description output action
  description="$(read_stack_description)"
  output="$(protection_decision "$description" 0 0)"
  action="${output%%$'\n'*}"
  printf '%s\n' "${output#*$'\n'}"
  if [ "$action" != "continue" ]; then
    echo "The deployment user cannot change termination protection. An administrator must enable it before deployment continues."
    echo "Deployment stopped."
    exit 1
  fi
}

ensure_termination_protection() {
  local limit interval elapsed description output action
  if [ "$ENVIRONMENT" != "platform" ]; then
    require_termination_protection
    return
  fi
  limit="${PLATFORM_TERMINATION_WAIT_SECONDS:-1800}"
  case "$limit" in
    ''|*[!0-9]*)
      echo "PLATFORM_TERMINATION_WAIT_SECONDS must be a number of seconds."
      exit 1
      ;;
  esac
  if [ "$limit" -gt 1800 ]; then
    limit=1800
  fi
  interval=30
  elapsed=0
  while true; do
    description="$(read_stack_description)"
    output="$(protection_decision "$description" "$elapsed" "$limit")"
    action="${output%%$'\n'*}"
    printf '%s\n' "${output#*$'\n'}"
    case "$action" in
      continue) return 0 ;;
      wait)
        sleep "$interval"
        elapsed=$((elapsed + interval))
        ;;
      *)
        echo "Deployment stopped."
        exit 1
        ;;
    esac
  done
}

platform_recorded_cognito_lifecycle() {
  aws cloudformation describe-stacks \
    --stack-name "$STACK_NAME" \
    --region "$AWS_REGION" \
    --query "Stacks[0].Parameters[?ParameterKey=='CognitoLifecycle'].ParameterValue | [0]" \
    --output text
}

ensure_platform_update_is_ready() {
  local lifecycle
  lifecycle="$(platform_recorded_cognito_lifecycle)"
  case "$lifecycle" in
    established)
      ensure_termination_protection
      ;;
    initial|None|"")
      echo "Platform Cognito lifecycle is ${lifecycle:-unset}. The established update runs before the termination-protection wait."
      ;;
    *)
      echo "Platform Cognito lifecycle is ${lifecycle}. Deployment stopped."
      exit 1
      ;;
  esac
}

require_platform() {
  local pool worker
  pool="$(physical_id AdminUserPool)"
  if [ -z "$pool" ] || [ "$pool" = "None" ] || [ "$pool" = "eu-west-2_Pw5MnHIuu" ]; then
    echo "Production Cognito user pool was not created as a new pool."
    exit 1
  fi
  worker="$(physical_id ChatEmailWorkerFunction)"
  if [ "$worker" != "occasionfun-co-uk-prod-chat-email" ]; then
    echo "Chat email worker does not use the production name."
    exit 1
  fi
  if aws cloudformation describe-stack-resource \
    --stack-name "$STACK_NAME" \
    --logical-resource-id LeadsTable \
    --region "$AWS_REGION" \
    >/dev/null 2>&1; then
    echo "Platform stack must not own the leads table."
    exit 1
  fi
}

require_identity() {
  if [ "$ENVIRONMENT" = "platform" ]; then
    require_platform
  else
    require_names
    require_endpoint
  fi
}

require_names() {
  require_physical LeadsTable "$EXPECTED_TABLE"
  require_physical ContactFunction "$EXPECTED_CONTACT_FUNCTION"
  require_physical ContactRetryFunction "$EXPECTED_RETRY_FUNCTION"
  require_physical ContactLogGroup "$EXPECTED_CONTACT_LOG_GROUP"
  require_physical ContactRetryLogGroup "$EXPECTED_RETRY_LOG_GROUP"
  if [ -n "$EXPECTED_API_ID" ]; then
    require_physical ContactHttpApi "$EXPECTED_API_ID"
  fi
}

stack_endpoint() {
  aws cloudformation describe-stacks \
    --stack-name "$STACK_NAME" \
    --region "$AWS_REGION" \
    --query "Stacks[0].Outputs[?OutputKey=='ContactEndpoint'].OutputValue | [0]" \
    --output text
}

require_endpoint() {
  local endpoint
  endpoint="$(stack_endpoint)"
  if [ "$ENVIRONMENT" = "demo" ]; then
    if [ "$endpoint" != "$EXPECTED_ENDPOINT" ]; then
      echo "Deployed API endpoint is not the existing demo endpoint."
      echo "Expected: $EXPECTED_ENDPOINT"
      echo "Actual: $endpoint"
      exit 1
    fi
  fi
  if [ "$ENVIRONMENT" = "prod" ]; then
    case "$endpoint" in
      *0e6zpkvbkj*)
        echo "Production endpoint points at the demo API. The change was refused."
        exit 1
        ;;
      https://*.execute-api.eu-west-2.amazonaws.com/contact) ;;
      *)
        echo "Production endpoint is not an eu-west-2 execute-api contact URL."
        echo "Actual: $endpoint"
        exit 1
        ;;
    esac
    if [ "$endpoint" != "$EXPECTED_ENDPOINT" ]; then
      echo "Deployed API endpoint is not the existing production endpoint."
      echo "Expected: $EXPECTED_ENDPOINT"
      echo "Actual: $endpoint"
      exit 1
    fi
  fi
  echo "Contact endpoint check passed."
}

describe_stderr="$(mktemp)"
describe_reason="$(mktemp)"
set +e
stack_status="$(aws cloudformation describe-stacks --stack-name "$STACK_NAME" --region "$AWS_REGION" --query "Stacks[0].StackStatus" --output text 2>"$describe_stderr")"
describe_status=$?
classification="$(run_node "$ROOT/scripts/classify-stack-describe.mjs" --exit-status "$describe_status" --stack-name "$STACK_NAME" --stderr-file "$describe_stderr" 2>"$describe_reason")"
classify_status=$?
set -e
if [ "$classify_status" -ne 0 ]; then
  echo "Could not determine whether stack ${STACK_NAME} exists (${classification:-$(cat "$describe_reason")}). No change set was created."
  echo "aws cloudformation describe-stacks --stack-name ${STACK_NAME} --region ${AWS_REGION} exited ${describe_status}."
  if [ -s "$describe_stderr" ]; then
    echo "AWS CLI stderr:"
    cat "$describe_stderr"
  fi
  exit 1
fi

case "$classification" in
  exists)
    case "$stack_status" in
      CREATE_COMPLETE|UPDATE_COMPLETE|UPDATE_ROLLBACK_COMPLETE|IMPORT_COMPLETE)
        require_identity
        if [ "$ENVIRONMENT" = "prod" ]; then
          require_termination_protection
        elif [ "$ENVIRONMENT" = "platform" ]; then
          ensure_platform_update_is_ready
        fi
        change_mode="update"
        ;;
      *)
        echo "Stack ${STACK_NAME} is ${stack_status:-unavailable}. Refusing to create a change set."
        exit 1
        ;;
    esac
    ;;
  missing)
    if [ "$ALLOW_CREATE" != "true" ]; then
      echo "Stack ${STACK_NAME} does not exist. Refusing to create it."
      exit 1
    fi
    change_mode="create"
    ;;
  *)
    echo "Could not determine whether stack ${STACK_NAME} exists. No change set was created."
    exit 1
    ;;
esac

case "$ENVIRONMENT" in
  demo) source_template="template.demo.yaml" ;;
  prod) source_template="template.production.yaml" ;;
  platform) source_template="template.platform.yaml" ;;
  *)
    echo "The deployment environment must be demo, prod, or platform."
    exit 1
    ;;
esac
if [ ! -f "$ROOT/infra/contact-api/$source_template" ]; then
  echo "Rendered template ${source_template} is missing."
  exit 1
fi
echo "Building the contact API bundles."
npm run build --prefix "$ROOT/infra/contact-api"
run_node "$ROOT/scripts/assert-lambda-bundle.mjs" \
  "$ROOT/infra/contact-api/dist/handler.js" \
  "$ROOT/infra/contact-api/chat-idle-dist/handler.js" \
  "$ROOT/infra/contact-api/chat-dispatch-dist/handler.js" \
  "$ROOT/infra/contact-api/chat-email-dist/handler.js"
echo "Packaging ${source_template}."
(
  cd "$ROOT/infra/contact-api"
  sam build --template "$source_template"
)
build_dir="$ROOT/infra/contact-api/.aws-sam/build"
template="$build_dir/template.yaml"
if [ ! -f "$template" ]; then
  echo "SAM build output is missing. Run sam build before deployment."
  exit 1
fi
while IFS= read -r uri; do
  uri="${uri%$'\r'}"
  uri="${uri%\"}"
  uri="${uri#\"}"
  uri="${uri%\'}"
  uri="${uri#\'}"
  case "$uri" in
    ""|s3://*|http://*|https://*) continue ;;
    /*|[A-Za-z]:*) artifact="$uri" ;;
    *) artifact="$build_dir/$uri" ;;
  esac
  if [ ! -e "$artifact" ]; then
    echo "SAM build did not produce ${uri}. Refusing to package."
    exit 1
  fi
done < <(sed -n 's/^[[:space:]]*CodeUri:[[:space:]]*//p' "$template")
if [ "$ENVIRONMENT" = "demo" ]; then
  run_node "$ROOT/scripts/assert-demo-analytics-template.mjs" --template "$template"
fi

S3_PREFIX="$ENVIRONMENT"
if [ "$ENVIRONMENT" = "platform" ]; then
  S3_PREFIX="prod-platform"
fi

apply_platform_cognito_lifecycle() {
  local lifecycle="$1"
  local rewritten
  if [ "$ENVIRONMENT" != "platform" ]; then
    return 0
  fi
  case "$lifecycle" in
    initial|established) ;;
    *)
      echo "Platform Cognito lifecycle must be initial or established."
      exit 1
      ;;
  esac
  rewritten="$(mktemp)"
  PARAMETER_TEMP_FILES+=("$rewritten")
  grep -v 'CognitoLifecycle:' "$PARAMETERS_FILE" > "$rewritten" || true
  printf 'CognitoLifecycle: %s\n' "$lifecycle" >> "$rewritten"
  PARAMETERS_FILE="$rewritten"
  echo "Platform Cognito lifecycle for this change set: ${lifecycle}."
}

append_sam_parameter_overrides() {
  local overrides_output override found
  if ! overrides_output="$(run_node "$ROOT/scripts/sam-parameter-overrides.mjs" --file "$PARAMETERS_FILE")"; then
    echo "Parameter overrides could not be read. No change set was created."
    exit 1
  fi
  sam_args+=(--parameter-overrides)
  found=0
  while IFS= read -r override || [ -n "$override" ]; do
    override="${override%$'\r'}"
    if [ -z "$override" ]; then
      continue
    fi
    case "$override" in
      file://*)
        echo "Refusing to pass a file URI to sam deploy."
        exit 1
        ;;
    esac
    sam_args+=("$override")
    found=1
  done <<< "$overrides_output"
  if [ "$found" -eq 0 ]; then
    echo "Parameter overrides are missing. No change set was created."
    exit 1
  fi
}

deploy_reviewed_change_set() {
log="$(mktemp)"
PARAMETER_TEMP_FILES+=("$log")
sam_args=(
  deploy
  --template-file "$template"
  --stack-name "$STACK_NAME"
  --region "$AWS_REGION"
  --capabilities CAPABILITY_IAM CAPABILITY_NAMED_IAM CAPABILITY_AUTO_EXPAND
  --resolve-s3
  --s3-prefix "$S3_PREFIX"
  --no-execute-changeset
  --no-confirm-changeset
  --no-fail-on-empty-changeset
)
append_sam_parameter_overrides
if [ "$ENVIRONMENT" = "demo" ]; then
  sam_args+=(--role-arn "$DEMO_CLOUDFORMATION_ROLE_ARN")
elif [ "$ENVIRONMENT" = "prod" ]; then
  sam_args+=(--role-arn "$PRODUCTION_CLOUDFORMATION_ROLE_ARN")
elif [ "$ENVIRONMENT" = "platform" ]; then
  sam_args+=(--role-arn "$PLATFORM_CLOUDFORMATION_ROLE_ARN")
fi
set +e
sam "${sam_args[@]}" \
  | tee "$log"
deploy_status="${PIPESTATUS[0]}"
set -e
if [ "$deploy_status" -ne 0 ]; then
  echo "Change set creation failed. No change set was executed."
  exit "$deploy_status"
fi

bucket="$(sed -n 's/.*Deployment s3 bucket[^:]*:[[:space:]]*//p' "$log" | head -n 1 | tr -d '\r')"
case "$bucket" in
  "" )
    echo "Deployment artifact bucket was not reported. No change set was executed."
    exit 1
    ;;
  occasionfun.co.uk|www.occasionfun.co.uk)
    echo "Refusing to store deployment artifacts in a website bucket."
    exit 1
    ;;
esac

if grep -q "No changes to deploy" "$log"; then
  echo "CloudFormation reported no changes. Existing resources were left in place."
  require_identity
  if [ "$ENVIRONMENT" = "platform" ]; then
    retain_platform_stack_policy
  fi
  return 0
fi

arn="$(sed -n 's/.*\(arn:aws:cloudformation:[^ ]*changeSet[^ ]*\).*/\1/p' "$log" | tail -n 1 | tr -d '\r')"
if [ -z "$arn" ]; then
  echo "Change set ARN was not found. No change set was executed."
  exit 1
fi

for _ in $(seq 1 60); do
  description="$(aws cloudformation describe-change-set --change-set-name "$arn" --region "$AWS_REGION" --output json)"
  status="$(printf '%s' "$description" | jq -r '.Status')"
  case "$status" in
    CREATE_COMPLETE) break ;;
    FAILED)
      echo "Change set failed and was not executed."
      printf '%s' "$description" | jq -r '.StatusReason // "No reason reported."'
      exit 1
      ;;
    CREATE_PENDING|CREATE_IN_PROGRESS) sleep 5 ;;
    *)
      echo "Unexpected change set status: ${status}. It was not executed."
      exit 1
      ;;
  esac
done
if [ "${status:-}" != "CREATE_COMPLETE" ]; then
  echo "Change set was not ready. It was not executed."
  exit 1
fi

changes="$(mktemp --suffix=.json)"
PARAMETER_TEMP_FILES+=("$changes")
printf '%s' "$description" | jq '{Changes: (.Changes // [])}' > "$changes"
token="$(printf '%s' "$description" | jq -r '.NextToken // empty')"
while [ -n "$token" ]; do
  page="$(aws cloudformation describe-change-set --change-set-name "$arn" --region "$AWS_REGION" --next-token "$token" --output json)"
  jq -s '{Changes: (.[0].Changes + (.[1].Changes // []))}' "$changes" <(printf '%s' "$page" | jq '{Changes: (.Changes // [])}') > "${changes}.next"
  mv "${changes}.next" "$changes"
  token="$(printf '%s' "$page" | jq -r '.NextToken // empty')"
done

checker_args=(
  --mode "$change_mode"
  --file "$changes"
)
if [ "$ENVIRONMENT" = "demo" ]; then
  analytics_deployment="$(sed -n 's/^AnalyticsDeployment:[[:space:]]*//p' "$PARAMETERS_FILE" | head -n 1 | tr -d '\r"')"
  analytics_deployment="${analytics_deployment#"${analytics_deployment%%[![:space:]]*}"}"
  analytics_deployment="${analytics_deployment%"${analytics_deployment##*[![:space:]]}"}"
  if [ -z "$analytics_deployment" ]; then
    analytics_deployment="disabled"
  fi
  case "$analytics_deployment" in
    enabled|disabled) ;;
    *)
      echo "AnalyticsDeployment must be enabled or disabled."
      exit 1
      ;;
  esac
  measure_edge="$(sed -n 's/^MeasureEdge:[[:space:]]*//p' "$PARAMETERS_FILE" | head -n 1 | tr -d '\r"')"
  measure_edge="${measure_edge#"${measure_edge%%[![:space:]]*}"}"
  measure_edge="${measure_edge%"${measure_edge##*[![:space:]]}"}"
  if [ -z "$measure_edge" ]; then
    measure_edge="disabled"
  fi
  case "$measure_edge" in
    enabled|disabled) ;;
    *)
      echo "MeasureEdge must be enabled or disabled."
      exit 1
      ;;
  esac
  checker_args+=(--environment demo --analytics-deployment "$analytics_deployment" --measure-edge "$measure_edge")
elif [ "$ENVIRONMENT" = "prod" ] || [ "$ENVIRONMENT" = "platform" ]; then
  checker_args+=(--environment "$ENVIRONMENT")
fi
if ! run_node "$ROOT/scripts/assert-safe-change-set.mjs" "${checker_args[@]}"; then
  echo "Deleting the unexecuted change set."
  aws cloudformation delete-change-set --change-set-name "$arn" --region "$AWS_REGION" || true
  exit 1
fi

if [ "$NO_EXECUTE" = "true" ]; then
  echo "Change set passed the safety check and was not executed."
  echo "Change set ARN: ${arn}"
  exit 0
fi

aws cloudformation execute-change-set --change-set-name "$arn" --region "$AWS_REGION"
if [ "$change_mode" = "create" ]; then
  aws cloudformation wait stack-create-complete --stack-name "$STACK_NAME" --region "$AWS_REGION"
else
  aws cloudformation wait stack-update-complete --stack-name "$STACK_NAME" --region "$AWS_REGION"
fi
}

if [ "$ENVIRONMENT" = "platform" ]; then
  if [ "$change_mode" = "create" ]; then
    apply_platform_cognito_lifecycle initial
  else
    apply_platform_cognito_lifecycle established
  fi
fi
deploy_reviewed_change_set
if [ "$ENVIRONMENT" = "platform" ] && [ "$change_mode" = "create" ]; then
  echo "Initial platform creation completed. Enabling Cognito and DynamoDB deletion protection before later stages."
  change_mode="update"
  apply_platform_cognito_lifecycle established
  deploy_reviewed_change_set
fi

if [ "$ENVIRONMENT" = "platform" ]; then
  retain_platform_stack_policy
fi
require_identity
if [ "$ENVIRONMENT" = "prod" ]; then
  require_termination_protection
elif [ "$ENVIRONMENT" = "platform" ]; then
  ensure_termination_protection
fi
echo "Stack ${STACK_NAME} update completed without replacing protected resources."
