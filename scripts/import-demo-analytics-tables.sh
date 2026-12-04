#!/usr/bin/env bash
# Prepare or create a CloudFormation IMPORT change set for the two existing
# Demo analytics tables. This script does not execute a change set.
# The normal deploy-contact-stack.sh flow is not used and is not modified.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
STACK_NAME="occasionfun-co-uk-contact"
REGION="eu-west-2"
ROLE_ARN="arn:aws:iam::796174527529:role/occasionfun-cloudformation-demo"
TEMPLATE="$ROOT/infra/contact-api/template.demo-analytics-table-import.json"
IMPORTS="$ROOT/infra/contact-api/demo-analytics-table-import-resources.json"
CREATE="false"

while [ "$#" -gt 0 ]; do
  case "$1" in
    --create-change-set) CREATE="true"; shift ;;
    *)
      echo "Unknown argument: $1"
      exit 1
      ;;
  esac
done

if [ "$STACK_NAME" != "occasionfun-co-uk-contact" ] || [ "$REGION" != "eu-west-2" ]; then
  echo "This import is only for the Demo contact stack in eu-west-2."
  exit 1
fi
case "$ROLE_ARN" in
  *occasionfun-cloudformation-production*)
    echo "Refusing the production CloudFormation role."
    exit 1
    ;;
esac

node --input-type=module -e "
import {readFileSync} from 'node:fs';
const template = JSON.parse(readFileSync(process.argv[1], 'utf8'));
const imports = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const ids = Object.keys(template.Resources);
const imported = ['VisitorsTable', 'PageViewsTable'];
if (imports.length !== 2) throw new Error('Import mapping must contain two resources.');
for (const entry of imports) {
  if (entry.ResourceType !== 'AWS::DynamoDB::Table') throw new Error('Import type must be AWS::DynamoDB::Table.');
  if (!imported.includes(entry.LogicalResourceId)) throw new Error('Unexpected import logical ID.');
  if (!entry.ResourceIdentifier || !entry.ResourceIdentifier.TableName) throw new Error('Import identifier must be TableName.');
}
for (const id of imported) {
  const resource = template.Resources[id];
  if (!resource || resource.Type !== 'AWS::DynamoDB::Table') throw new Error(id + ' is missing.');
  if (resource.DeletionPolicy !== 'Retain' || resource.UpdateReplacePolicy !== 'Retain') throw new Error(id + ' must retain on delete and replace.');
}
const forbidden = ['AnalyticsIngestLogGroup','AnalyticsIngestRole','AnalyticsIngestFunction','AnalyticsIngestFunctionPostCollectPermission','AnalyticsHttpApi','AnalyticsHttpApiApiGatewayDefaultStage'];
for (const id of forbidden) {
  if (ids.includes(id)) throw new Error('Import template adds ' + id + '.');
}
if (ids.length !== 30) throw new Error('Import template must contain the current 28 resources plus two tables.');
if (JSON.stringify(template).includes('dynamodb:DeleteTable')) throw new Error('Import template must not grant DeleteTable.');
console.log('Import template contains the current stack resources plus VisitorsTable and PageViewsTable.');
" "$TEMPLATE" "$IMPORTS"

echo "Import change set type: IMPORT"
echo "Stack: $STACK_NAME"
echo "Region: $REGION"
echo "Role: $ROLE_ARN"
echo "This script does not execute the change set."

if [ "$CREATE" != "true" ]; then
  echo "Local check only. Re-run with --create-change-set to create the unexecuted import change set."
  exit 0
fi

CHANGE_SET_NAME="demo-analytics-table-import-$(date +%s)"
TEMPLATE_URI="$TEMPLATE"
IMPORTS_URI="$IMPORTS"
if command -v cygpath >/dev/null 2>&1; then
  TEMPLATE_URI="$(cygpath -m "$TEMPLATE")"
  IMPORTS_URI="$(cygpath -m "$IMPORTS")"
fi
MSYS_NO_PATHCONV=1 aws cloudformation create-change-set \
  --stack-name "$STACK_NAME" \
  --change-set-name "$CHANGE_SET_NAME" \
  --change-set-type IMPORT \
  --template-body "file://$TEMPLATE_URI" \
  --resources-to-import "file://$IMPORTS_URI" \
  --role-arn "$ROLE_ARN" \
  --region "$REGION" \
  --capabilities CAPABILITY_IAM CAPABILITY_NAMED_IAM \
  --parameters \
    ParameterKey=Environment,UsePreviousValue=true \
    ParameterKey=SmtpSecretArn,UsePreviousValue=true \
    ParameterKey=AllowedOrigins,UsePreviousValue=true \
    ParameterKey=AdminDeploymentPhase,UsePreviousValue=true

echo "Created unexecuted import change set: $CHANGE_SET_NAME"
echo "Describe it and confirm exactly two Import actions before any execution."
echo "This script stops here and does not execute the change set."
