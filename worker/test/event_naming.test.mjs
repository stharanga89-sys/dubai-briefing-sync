import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  EVENT_CATALOG,
  TRIGGER_CATALOG,
  WEBHOOK_CATALOG,
  formatStructuredEvent,
  isValidObjectActionName,
  normalizeTriggerName
} from "../src/worker.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC_DIR = path.join(__dirname, "..", "src");

test("All catalogued events, triggers, and webhooks strictly adhere to snake_case object_action naming", () => {
  for (const [key, value] of Object.entries(EVENT_CATALOG)) {
    assert.ok(isValidObjectActionName(value), `EVENT_CATALOG.${key} ('${value}') must follow object_action naming`);
  }
  for (const [key, value] of Object.entries(TRIGGER_CATALOG)) {
    assert.ok(isValidObjectActionName(value), `TRIGGER_CATALOG.${key} ('${value}') must follow object_action naming`);
  }
  for (const [key, value] of Object.entries(WEBHOOK_CATALOG)) {
    assert.ok(isValidObjectActionName(value), `WEBHOOK_CATALOG.${key} ('${value}') must follow object_action naming`);
  }
});

test("isValidObjectActionName rejects camelCase, kebab-case, dot-notation, noun-noun, and action_object inversions", () => {
  const valid = [
    "translation_recorded",
    "worker_failed",
    "workflow_dispatched",
    "failsafe_executed",
    "concierge_replied",
    "advisory_cache_rejected",
    "request_rate_limited",
    "deployment_rolled_back",
    "ai_call_timed_out"
  ];
  for (const name of valid) {
    assert.equal(isValidObjectActionName(name), true, `Expected '${name}' to be valid object_action`);
  }

  const invalid = [
    "translationMetric",
    "edge-failsafe",
    "worker.failed",
    "translation_metric",
    "worker_error",
    "workflow_dispatch",
    "schedule",
    "cli",
    "dispatch_workflow",
    "record_translation",
    "send_webhook",
    "OrderCreated",
    ""
  ];
  for (const name of invalid) {
    assert.equal(isValidObjectActionName(name), false, `Expected '${name}' to be rejected`);
  }
});

test("normalizeTriggerName migrates legacy platform and kebab-case triggers to canonical object_action names", () => {
  assert.equal(normalizeTriggerName("workflow_dispatch"), "workflow_dispatched");
  assert.equal(normalizeTriggerName("schedule"), "schedule_triggered");
  assert.equal(normalizeTriggerName("edge-failsafe"), "failsafe_executed");
  assert.equal(normalizeTriggerName("cli"), "cli_invoked");
  assert.equal(normalizeTriggerName("push"), "branch_pushed");
  assert.equal(normalizeTriggerName("pull_request"), "pull_request_opened");
  assert.equal(normalizeTriggerName("repository_dispatch"), "repository_dispatched");
  assert.equal(normalizeTriggerName("custom_sync_triggered"), "custom_sync_triggered");
  assert.equal(normalizeTriggerName("invalid-noun-only"), "system_triggered");
});

test("formatStructuredEvent rejects non-object_action event identifiers", () => {
  const validJson = JSON.parse(formatStructuredEvent("concierge_replied", { lang: "en" }));
  assert.equal(validJson.event, "concierge_replied");
  assert.equal(validJson.lang, "en");

  assert.throws(() => formatStructuredEvent("translation_metric", {}), /Invalid object_action event name/);
  assert.throws(() => formatStructuredEvent("worker_error", {}), /Invalid object_action event name/);
  assert.throws(() => formatStructuredEvent("dispatch_workflow", {}), /Invalid object_action event name/);
});

test("Static repo audit: zero legacy event or trigger literals remain in worker/src", () => {
  const srcFiles = fs.readdirSync(SRC_DIR).filter((f) => f.endsWith(".js"));
  for (const file of srcFiles) {
    const content = fs.readFileSync(path.join(SRC_DIR, file), "utf8");
    if (file === "event_catalog.js") continue;

    // Forbid raw legacy event strings
    for (const legacy of ['"translation_metric"', '"worker_error"', '"edge-failsafe"']) {
      assert.ok(!content.includes(legacy), `Legacy non-object_action identifier ${legacy} found in worker/src/${file}`);
    }

    // Any inline event: "..." literal in source must satisfy object_action validation
    const eventLiterals = [...content.matchAll(/\bevent\s*:\s*["']([^"']+)["']/g)];
    for (const m of eventLiterals) {
      assert.ok(
        isValidObjectActionName(m[1]),
        `Non-compliant event literal '${m[1]}' found in worker/src/${file}`
      );
    }

    // Any inline triggerSource: "..." literal in source must satisfy object_action validation
    const triggerLiterals = [...content.matchAll(/\btriggerSource\s*:\s*["']([^"']+)["']/g)];
    for (const m of triggerLiterals) {
      assert.ok(
        isValidObjectActionName(m[1]),
        `Non-compliant triggerSource literal '${m[1]}' found in worker/src/${file}`
      );
    }
  }
});
