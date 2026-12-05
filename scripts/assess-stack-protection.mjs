const STABLE_STATUSES = new Set([
  "CREATE_COMPLETE",
  "UPDATE_COMPLETE",
  "UPDATE_ROLLBACK_COMPLETE",
  "IMPORT_COMPLETE",
]);

function option(argv, name) {
  const index = argv.indexOf(name);
  return index === -1 ? "" : argv[index + 1] ?? "";
}

export function assessStackProtection({
  accountId,
  region,
  stackName,
  description,
  elapsedSeconds = 0,
  limitSeconds = 0,
}) {
  const stack = description && typeof description === "object" ? description : null;
  const arn = typeof stack?.StackId === "string" ? stack.StackId : "";
  const prefix = `arn:aws:cloudformation:${region}:${accountId}:stack/${stackName}/`;
  if (!arn.startsWith(prefix)) {
    return {
      action: "stop",
      reason: `Described stack ${arn || "missing"} is not ${prefix}. Deployment stopped.`,
    };
  }
  const status = typeof stack.StackStatus === "string" ? stack.StackStatus : "";
  if (!STABLE_STATUSES.has(status)) {
    return {
      action: "stop",
      reason: `Stack ${arn} is ${status || "unavailable"}. Refusing to continue.`,
    };
  }
  const enabled = stack.EnableTerminationProtection === true || stack.EnableTerminationProtection === "true";
  if (enabled) {
    return { action: "continue", reason: `Termination protection is enabled on ${arn}.` };
  }
  const limit = Number(limitSeconds);
  const elapsed = Number(elapsedSeconds);
  if (!Number.isInteger(limit) || limit < 0 || limit > 1800 || !Number.isInteger(elapsed) || elapsed < 0) {
    return {
      action: "stop",
      reason: "PLATFORM_TERMINATION_WAIT_SECONDS must be a whole number of seconds from 0 through 1800.",
    };
  }
  if (elapsed >= limit) {
    return {
      action: "timeout",
      reason: `Timed out after ${limit} seconds waiting for termination protection on ${arn}. Deployment stopped.`,
    };
  }
  return {
    action: "wait",
    reason: `Stack ${arn} does not have termination protection enabled. An administrator must enable termination protection on ${stackName} in account ${accountId}, region ${region}. The deployment identity cannot change termination protection. This job only reads the stack.`,
  };
}

function readDescription(value) {
  if (!value || value === "null" || value === "None") return null;
  return JSON.parse(value);
}

if (process.argv[1] && process.argv[1].endsWith("assess-stack-protection.mjs")) {
  try {
    const decision = assessStackProtection({
      accountId: option(process.argv, "--account-id"),
      region: option(process.argv, "--region"),
      stackName: option(process.argv, "--stack-name"),
      description: readDescription(option(process.argv, "--description")),
      elapsedSeconds: Number(option(process.argv, "--elapsed") || "0"),
      limitSeconds: Number(option(process.argv, "--limit") || "0"),
    });
    process.stdout.write(`${decision.action}\n${decision.reason}\n`);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Stack description could not be read.";
    process.stdout.write(`stop\n${message}\n`);
  }
}
