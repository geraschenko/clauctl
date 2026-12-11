/**
 * A mounted `InteractiveMode` that a test feeds events, reading the
 * transcript's resolved and pending parts off the screen.
 */

import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { nextAgentState } from "../../../core/agent-state/index.ts";
import type { AgentEvent, AgentState } from "../../../core/protocol/index.ts";
import type { SessionEntry } from "../../../core/session/file.ts";
import { mount, type MountedMode } from "./mount.ts";

/** The transcript's lines in its two parts, read off the screen: the
 *  resolved part runs from the welcome line to the boundary rule, the
 *  pending part from there to the status area (the activity spinner) or
 *  the editor's top rule. Lines are trimmed, blank ones dropped, and the
 *  terminal's OSC 133 prompt marks removed. */
export function transcriptParts(screen: string): {
  resolved: string[];
  pending: string[];
} {
  const lines = screen
    .split("\n")
    // eslint-disable-next-line no-control-regex
    .map((line) => line.replaceAll(/\u001b?\]133;[A-Z]\u0007?/g, "").trim())
    .filter((line) => line !== "");
  const isRule = (line: string): boolean => /^─+$/.test(line);
  const welcome = lines.findIndex((line) => line.startsWith("Welcome to"));
  assert.notEqual(welcome, -1, "no welcome line");
  const boundary = lines.findIndex(isRule);
  assert.ok(boundary > welcome, "no resolved boundary");
  const afterBoundary = lines.slice(boundary + 1);
  const pendingEnd = afterBoundary.findIndex(
    (line) => isRule(line) || /^[⠀-⣿] /.test(line),
  );
  assert.notEqual(pendingEnd, -1, "no end of the pending part");
  return {
    resolved: lines.slice(welcome + 1, boundary),
    pending: afterBoundary.slice(0, pendingEnd),
  };
}

export interface ModeUnderTest extends MountedMode {
  /** Folds each event and delivers it with its state, as the protocol
   *  client does. */
  deliver: (...events: AgentEvent[]) => void;
  parts: () => ReturnType<typeof transcriptParts>;
}

/** A mode attached at `seed` with the history entries the seed has
 *  observed. */
export function attachModeUnderTest(
  t: TestContext,
  seed: AgentState,
  historyEntries: readonly SessionEntry[],
  startupWarnings: string[] = [],
): ModeUnderTest {
  const mountedMode = mount(seed, historyEntries, {
    showResolvedBoundary: true,
    startupWarnings,
  });
  // A working agent's spinner would keep the process alive.
  t.after(() => mountedMode.mode.dispose());
  let state = seed;
  return {
    ...mountedMode,
    deliver: (...events) => {
      for (const event of events) {
        state = nextAgentState(state, event);
        mountedMode.mode.handleEvent(event, state);
      }
    },
    parts: () => transcriptParts(mountedMode.screen()),
  };
}

/** Both parts' lines, top to bottom. */
export const transcriptLines = ({
  resolved,
  pending,
}: ReturnType<typeof transcriptParts>): string[] => [...resolved, ...pending];
