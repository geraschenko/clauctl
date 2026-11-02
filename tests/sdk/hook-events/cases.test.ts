// Checks EVENT_COVERAGE (cases.ts) against the scenarios it names. FREE:
// no session runs; the imports load the live-gated harness.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { HookEvent } from "@anthropic-ai/claude-agent-sdk";
import { EVENT_COVERAGE } from "./cases.ts";
import { COMMON_SESSION_EVENTS, TRIGGER_KEYS, TRIGGERS } from "./scenarios.ts";

const coverage = Object.entries(EVENT_COVERAGE) as [
  HookEvent,
  (typeof EVENT_COVERAGE)[HookEvent],
][];

test("the common-session entries are COMMON_SESSION_EVENTS", () => {
  assert.deepEqual(
    coverage
      .filter(([, where]) => where.kind === "commonSession")
      .map(([event]) => event)
      .sort(),
    [...COMMON_SESSION_EVENTS].sort(),
  );
});

test("a trigger entry's trigger answers its event", () => {
  for (const [event, where] of coverage) {
    if (where.kind === "trigger") {
      const answered: readonly HookEvent[] = TRIGGERS[where.trigger].events;
      assert.ok(
        answered.includes(event),
        `${where.trigger} doesn't answer ${event}`,
      );
    }
  }
});

test("every event a trigger answers is covered by a scenario that fires it", () => {
  for (const key of TRIGGER_KEYS) {
    for (const event of TRIGGERS[key].events) {
      const where = EVENT_COVERAGE[event];
      assert.ok(
        where.kind === "commonSession" || where.kind === "trigger",
        `${key} answers ${event}, covered as ${where.kind}`,
      );
    }
  }
});
