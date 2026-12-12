/**
 * InteractiveMode redraws the footer when its cache time next reads
 * differently, with no event arriving (docs/specs/cache-timer.md,
 * criterion 6). The clock and `setTimeout` are node:test's mocks.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { NonNullableUsage } from "@anthropic-ai/claude-agent-sdk";
import {
  freshSessionState,
  initialAgentState,
} from "../../core/agent-state/index.ts";
import { testSessionId } from "../../core/id-fixtures.ts";
import type { AgentState } from "../../core/protocol/index.ts";
import { mount } from "./tests/mount.ts";

const NOW_MS = Date.parse("2026-12-12T12:00:00.000Z");
const MINUTE_MS = 60_000;

/** A state whose query session's cache is expected to expire
 *  `minutesLeft` minutes after `NOW_MS`. */
function stateExpiringIn(minutesLeft: number): AgentState {
  const sessionId = testSessionId("aaaaaaaa-0000-4000-8000-000000000001");
  return {
    ...initialAgentState(),
    querySessionId: sessionId,
    sessions: {
      [sessionId]: {
        ...freshSessionState(),
        lastUsage: {
          input_tokens: 1_000,
          output_tokens: 1,
          cache_read_input_tokens: 84_000,
          cache_creation_input_tokens: 1_000,
        } as NonNullableUsage,
        cacheExpiryEstimateMs: NOW_MS + minutesLeft * MINUTE_MS,
      },
    },
  };
}

test("the footer's cache time is redrawn each minute until it has expired", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: NOW_MS });
  const { mode, ui, screen } = mount(stateExpiringIn(1.5), []);
  const requestRender = t.mock.method(ui, "requestRender");
  assert.ok(screen().includes("cache 98% 1min"), screen());

  // Half a minute on, under one minute is left.
  t.mock.timers.tick(30_000);
  assert.equal(requestRender.mock.callCount(), 0);
  t.mock.timers.tick(1);
  assert.equal(requestRender.mock.callCount(), 1);
  assert.ok(screen().includes("cache 98% 0min"), screen());

  // `0min` holds until the estimate itself.
  t.mock.timers.tick(MINUTE_MS - 2);
  assert.equal(requestRender.mock.callCount(), 1);
  t.mock.timers.tick(1);
  assert.equal(requestRender.mock.callCount(), 2);
  assert.ok(screen().includes("cache 98% expired"), screen());

  // Nothing is scheduled once it reads `expired`.
  t.mock.timers.tick(10 * MINUTE_MS);
  assert.equal(requestRender.mock.callCount(), 2);
  mode.dispose();
});

test("dispose cancels the cache-time timer", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: NOW_MS });
  const { mode, ui } = mount(stateExpiringIn(30), []);
  const requestRender = t.mock.method(ui, "requestRender");
  mode.dispose();
  t.mock.timers.tick(31 * MINUTE_MS);
  assert.equal(requestRender.mock.callCount(), 0);
});
