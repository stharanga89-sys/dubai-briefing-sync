// Canonical object_action event, trigger, and webhook naming catalog & validator.
// Enforces snake_case <object>_<action> identifiers across schemas, telemetry,
// APIs, and triggers — overriding camelCase/kebab-case conventions elsewhere.

const APPROVED_ACTIONS = new Set([
  "accepted",
  "activated",
  "archived",
  "blocked",
  "cached",
  "canceled",
  "cancelled",
  "checked",
  "cleared",
  "closed",
  "completed",
  "created",
  "degraded",
  "deleted",
  "delivered",
  "dispatched",
  "emitted",
  "executed",
  "expired",
  "failed",
  "fetched",
  "generated",
  "ignored",
  "initialized",
  "invoked",
  "loaded",
  "matched",
  "merged",
  "migrated",
  "opened",
  "parsed",
  "persisted",
  "prewarmed",
  "published",
  "pushed",
  "queued",
  "rate_limited",
  "received",
  "recorded",
  "recovered",
  "refreshed",
  "rejected",
  "removed",
  "replied",
  "requested",
  "resolved",
  "retried",
  "reverted",
  "rolled_back",
  "scheduled",
  "sent",
  "served",
  "skipped",
  "started",
  "stopped",
  "succeeded",
  "synced",
  "timed_out",
  "translated",
  "triggered",
  "updated",
  "validated",
  "verified",
  "warned",
  "written"
]);

const LEADING_VERB_PREFIXES = new Set([
  "create",
  "delete",
  "dispatch",
  "emit",
  "execute",
  "fetch",
  "generate",
  "invoke",
  "log",
  "publish",
  "record",
  "refresh",
  "reject",
  "run",
  "send",
  "sync",
  "translate",
  "trigger",
  "update",
  "validate",
  "write"
]);

export const OBJECT_ACTION_RE = /^[a-z][a-z0-9]*(?:_[a-z][a-z0-9]*)+$/;

export const EVENT_CATALOG = Object.freeze({
  ADVISORY_CACHE_REJECTED: "advisory_cache_rejected",
  ADVISORY_REFRESH_FAILED: "advisory_refresh_failed",
  ADVISORY_REFRESHED: "advisory_refreshed",
  CONCIERGE_REPLIED: "concierge_replied",
  FAILSAFE_EXECUTED: "failsafe_executed",
  FAILSAFE_FAILED: "failsafe_failed",
  FAILSAFE_SKIPPED: "failsafe_skipped",
  FEED_WARNED: "feed_warned",
  ADVISORY_STATUS_FAILED: "advisory_status_failed",
  TRANSLATION_CACHE_FAILED: "translation_cache_failed",
  TRANSLATION_DEGRADED: "translation_degraded",
  TRANSLATION_RECORDED: "translation_recorded",
  WORKER_FAILED: "worker_failed",
  WORKFLOW_DISPATCH_FAILED: "workflow_dispatch_failed",
  WORKFLOW_DISPATCH_SKIPPED: "workflow_dispatch_skipped",
  WORKFLOW_DISPATCHED: "workflow_dispatched"
});

export const TRIGGER_CATALOG = Object.freeze({
  BRANCH_PUSHED: "branch_pushed",
  CLI_INVOKED: "cli_invoked",
  CRON_TRIGGERED: "cron_triggered",
  FAILSAFE_EXECUTED: "failsafe_executed",
  PULL_REQUEST_OPENED: "pull_request_opened",
  REPOSITORY_DISPATCHED: "repository_dispatched",
  SCHEDULE_TRIGGERED: "schedule_triggered",
  SYSTEM_TRIGGERED: "system_triggered",
  WORKFLOW_DISPATCHED: "workflow_dispatched"
});

export const WEBHOOK_CATALOG = Object.freeze({
  GITHUB_WORKFLOW_DISPATCHED: "github_workflow_dispatched"
});

const LEGACY_TRIGGER_ALIASES = Object.freeze({
  cli: TRIGGER_CATALOG.CLI_INVOKED,
  cron: TRIGGER_CATALOG.CRON_TRIGGERED,
  "edge-failsafe": TRIGGER_CATALOG.FAILSAFE_EXECUTED,
  edge_failsafe: TRIGGER_CATALOG.FAILSAFE_EXECUTED,
  failsafe: TRIGGER_CATALOG.FAILSAFE_EXECUTED,
  pull_request: TRIGGER_CATALOG.PULL_REQUEST_OPENED,
  push: TRIGGER_CATALOG.BRANCH_PUSHED,
  repository_dispatch: TRIGGER_CATALOG.REPOSITORY_DISPATCHED,
  schedule: TRIGGER_CATALOG.SCHEDULE_TRIGGERED,
  workflow_dispatch: TRIGGER_CATALOG.WORKFLOW_DISPATCHED
});

/**
 * Validates that an event, trigger, or webhook identifier strictly follows
 * snake_case `object_action` naming (with an approved past-participle action
 * suffix and no inverted action_object prefix).
 */
export function isValidObjectActionName(name) {
  if (typeof name !== "string") return false;
  if (!OBJECT_ACTION_RE.test(name)) return false;
  const parts = name.split("_");
  if (parts.length < 2) return false;
  if (LEADING_VERB_PREFIXES.has(parts[0])) return false;

  // Support two-word past-participle actions (e.g., rate_limited, rolled_back, timed_out)
  if (parts.length >= 3) {
    const lastTwo = `${parts[parts.length - 2]}_${parts[parts.length - 1]}`;
    if (APPROVED_ACTIONS.has(lastTwo)) return true;
  }
  const last = parts[parts.length - 1];
  return APPROVED_ACTIONS.has(last);
}

/**
 * Normalizes a raw or legacy platform trigger identifier (e.g. "workflow_dispatch",
 * "schedule", "edge-failsafe", "cli") into a canonical snake_case `object_action`
 * trigger name.
 */
export function normalizeTriggerName(raw) {
  const cleaned = String(raw || "").trim().toLowerCase().slice(0, 48);
  if (!cleaned) return TRIGGER_CATALOG.SYSTEM_TRIGGERED;
  if (LEGACY_TRIGGER_ALIASES[cleaned]) {
    return LEGACY_TRIGGER_ALIASES[cleaned];
  }
  const snake = cleaned.replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  if (LEGACY_TRIGGER_ALIASES[snake]) {
    return LEGACY_TRIGGER_ALIASES[snake];
  }
  if (isValidObjectActionName(snake)) {
    return snake;
  }
  return TRIGGER_CATALOG.SYSTEM_TRIGGERED;
}

/**
 * Builds a structured log JSON string guaranteed to carry a valid `object_action`
 * event name.
 */
export function formatStructuredEvent(eventName, details = {}) {
  if (!isValidObjectActionName(eventName)) {
    throw new Error(`Invalid object_action event name: ${String(eventName)}`);
  }
  return JSON.stringify({
    event: eventName,
    ...details
  });
}
