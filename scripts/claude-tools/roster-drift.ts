/**
 * How a capture's built-in tool names differ from what we expect: from the
 * previous capture (tools that appeared or vanished), and from the SDK's
 * BUILTIN_TOOL_NAMES (names the SDK knows that the capture lacks). capture.ts
 * prints the drift and still writes the capture: a vanished tool is a cause
 * to find, not always a bug (docs/derisk/tool-roster/FINDINGS.md).
 */

import { BUILTIN_TOOL_NAMES } from "@anthropic-ai/claude-agent-sdk";

/**
 * BUILTIN_TOOL_NAMES entries a capture (SDK sessions on Linux, no MCP
 * servers or plugins, and their general-purpose and web-fetch subagents)
 * doesn't have, and why. Read from claude
 * 2.1.332's `isEnabled()` predicates (docs/derisk/tool-roster/FINDINGS.md);
 * the drift report keeps it current by naming any entry that was captured
 * after all, and any SDK name missing without an entry.
 */
const EXPECTED_ABSENT: Readonly<Record<string, string>> = {
  Glob: "replaced by find via Bash on non-Windows hosts",
  Grep: "replaced by grep via Bash on non-Windows hosts",
  TaskCreate:
    "legacy models, background jobs or CLAUDE_CODE_ENABLE_TODO_TOOLS only",
  TaskGet:
    "legacy models, background jobs or CLAUDE_CODE_ENABLE_TODO_TOOLS only",
  TaskList:
    "legacy models, background jobs or CLAUDE_CODE_ENABLE_TODO_TOOLS only",
  TaskUpdate:
    "legacy models, background jobs or CLAUDE_CODE_ENABLE_TODO_TOOLS only",
  TodoWrite: "the Task tools' condition plus CLAUDE_CODE_ENABLE_TASKS=false",
  ListMcpResourcesTool: "added per MCP server that declares resources",
  ReadMcpResourceTool: "added per MCP server that declares resources",
  ReadMcpResourceDirTool: "added per MCP server that declares resources",
  WaitForMcpServers: "only while an MCP server is pending",
  LSP: "only once a plugin's LSP server has connected",
  PowerShell: "Windows, or CLAUDE_CODE_USE_POWERSHELL_TOOL",
  Artifact: "off for SDK entrypoints unless CLAUDE_CODE_ARTIFACT",
  SendFeedback: "off for SDK entrypoints",
  EndConversation: "gate tengu_umber_kestrel, CLI entrypoint only",
  ClaudeDesign: "gate tengu_omelette_fouet",
  ShareOnboardingGuide: "gate tengu_flint_harbor_share",
  SetGoal: "interactive sessions only, gate tengu_propose_goal",
  SendUserMessage: "brief mode only (CLAUDE_CODE_BRIEF or its gates)",
  SendUserFile: "remote or bridge sessions only",
  ReadNotifications: "remote or bridge sessions only",
  ShowOnboardingRolePicker: "CLAUDE_CODE_REMOTE (Cowork) only",
  OfferChromeSetup: "hosts that render the Chrome setup offer only",
  Projects: "CLAUDE_PROJECT_UUID with policy allow_projects_tool only",
  propose_skills: "remote skill proposals only",
};

/** A tool name missing from the capture, and whether the binary still
 *  contains it as a string literal (absent: the tool was removed). */
export interface AbsentTool {
  name: string;
  isInBinary: boolean;
}

export interface RosterDrift {
  /** Captured now, not in the previous capture. */
  appeared: readonly string[];
  /** In the previous capture, not captured now. */
  vanished: readonly AbsentTool[];
  /** In BUILTIN_TOOL_NAMES, not captured, not in EXPECTED_ABSENT. */
  unexpectedlyAbsent: readonly AbsentTool[];
  /** In EXPECTED_ABSENT, yet captured: the list is stale. */
  expectedAbsentButCaptured: readonly string[];
}

/** The drift of `captured` from `previous` (undefined: no previous
 *  capture) and from BUILTIN_TOOL_NAMES; `binary` is the claude binary. */
export function rosterDrift(
  captured: readonly string[],
  previous: readonly string[] | undefined,
  binary: Buffer,
): RosterDrift {
  const capturedSet = new Set(captured);
  const absentTool = (name: string): AbsentTool => ({
    name,
    isInBinary: binary.includes(`"${name}"`),
  });
  return {
    appeared:
      previous === undefined
        ? []
        : captured.filter((name) => !previous.includes(name)),
    vanished: (previous ?? [])
      .filter((name) => !capturedSet.has(name))
      .map(absentTool),
    unexpectedlyAbsent: BUILTIN_TOOL_NAMES.filter(
      (name) => !capturedSet.has(name) && !(name in EXPECTED_ABSENT),
    ).map(absentTool),
    expectedAbsentButCaptured: Object.keys(EXPECTED_ABSENT).filter((name) =>
      capturedSet.has(name),
    ),
  };
}

/** One line per difference, each with what it suggests; empty: none. */
export function rosterDriftReport(drift: RosterDrift): string[] {
  const binaryNote = ({ name, isInBinary }: AbsentTool): string =>
    isInBinary
      ? `${name} (still in the binary: a gate or the capture environment turned it off)`
      : `${name} (not in the binary: removed)`;
  return [
    ...drift.appeared.map((name) => `appeared since the last capture: ${name}`),
    ...drift.vanished.map(
      (tool) => `vanished since the last capture: ${binaryNote(tool)}`,
    ),
    ...drift.unexpectedlyAbsent.map(
      (tool) =>
        `in BUILTIN_TOOL_NAMES but not captured, and not in EXPECTED_ABSENT: ${binaryNote(tool)}`,
    ),
    ...drift.expectedAbsentButCaptured.map(
      (name) =>
        `captured, but EXPECTED_ABSENT says it is absent: update roster-drift.ts (${name})`,
    ),
  ];
}
