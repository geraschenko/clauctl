/** The built-in sources: the default and the presets `--show` names
 *  (docs/specs/presentation-policy/stage-3-policy.md, Presets). */

import type { HookOutputKind } from "../../core/session/hook-output.ts";
import type { NoticeElement } from "../element/index.ts";
import type { ExpansionLevel } from "../element-view/index.ts";
import type {
  PlainElementKind,
  PolicyRule,
  PolicySource,
  PresentationPolicy,
} from "./policy.ts";

/** Claude Code's built-in tools without side effects: coalesced in
 *  the default source. Skill/Agent and MCP tools
 *  (`mcp__*`) stay visible: their activity is meaningful (or their effects
 *  unknowable). WebSearch is excluded despite being conceptually read-only:
 *  a network operation heavy enough that its activity stays visible in every
 *  presentation (claude keeps it visible too). WebFetch folds although
 *  claude keeps it visible (scripts/tui-parity/out/web-fetch.claude.txt):
 *  a decided divergence, because it is logically read-only (claude's
 *  main thread, given the web-fetch agent, has no WebFetch to show).
 *  ToolSearch stays despite
 *  claude hiding its calls entirely — the fold clause is informative. Bash
 *  stays collapsed (a decided divergence from claude, which folds
 *  read-only-looking commands). Update on drift of the
 *  CLI's tool set. */
const READ_ONLY_TOOLS: ReadonlySet<string> = new Set([
  "Read",
  "Grep",
  "Glob",
  "NotebookRead",
  "WebFetch",
  "ToolSearch",
  "TaskGet",
  "TaskList",
  "ListMcpResources",
  "ReadMcpResource",
  // Removed from the CLI in 2.1.280; kept so older transcripts still fold.
  // Remove after 2026-12-22.
  "TaskOutput",
]);

const ANY: PolicyRule["pattern"] = { match: "any" };

function plain(
  elementKind: PlainElementKind,
  level: ExpansionLevel,
): PolicyRule {
  return { pattern: { match: "plain", elementKind }, level };
}

function tool(name: string, level: ExpansionLevel): PolicyRule {
  return { pattern: { match: "tool", name }, level };
}

function notice(
  name: NoticeElement["notice"] | undefined,
  level: ExpansionLevel,
): PolicyRule {
  return { pattern: { match: "notice", notice: name }, level };
}

function anyEventHook(
  output: HookOutputKind,
  level: ExpansionLevel,
): PolicyRule {
  return { pattern: { match: "hook", event: undefined, output }, level };
}

/** The TUI's levels. */
export const DEFAULT_SOURCE: PolicySource = [
  { pattern: ANY, level: "collapsed" },
  plain({ kind: "prompt" }, "expanded"),
  plain({ kind: "injected" }, "expanded"),
  // A command's words show in full, as prompts do; its output by `*`.
  plain({ kind: "slashCommand" }, "expanded"),
  plain({ kind: "bashInput" }, "expanded"),
  plain({ kind: "assistantText" }, "expanded"),
  plain({ kind: "thinking" }, "expanded"),
  plain({ kind: "thinkingRedacted" }, "coalesced"),
  plain({ kind: "interrupt" }, "one-line"),
  plain({ kind: "control" }, "one-line"),
  // What the agent reports beside its entries shows in full: notices are
  // rare, and one that says much (a refusal, an anomaly) is the one to
  // read.
  notice(undefined, "expanded"),
  // Entries clauctl has no view for (turn_duration, …) show nothing.
  plain({ kind: "other" }, "hidden"),
  { pattern: { match: "attachment", type: undefined }, level: "hidden" },
  tool("Edit", "expanded"),
  tool("Write", "collapsed"),
  ...[...READ_ONLY_TOOLS].map((name) => tool(name, "coalesced")),
  // User-typed text shows in full, as prompts do.
  plain({ kind: "allowFeedback" }, "expanded"),
  anyEventHook("context", "one-line"),
  anyEventHook("stdout", "hidden"),
  // message, error, blocked, stopped: collapsed by `*`.
];

export const CONVERSATION_SOURCE: PolicySource = [
  { pattern: ANY, level: "hidden" },
  plain({ kind: "prompt" }, "expanded"),
  plain({ kind: "assistantText" }, "expanded"),
  plain({ kind: "compactSummary" }, "collapsed"),
  plain({ kind: "compactBoundary" }, "collapsed"),
  plain({ kind: "interrupt" }, "one-line"),
  plain({ kind: "control" }, "one-line"),
  tool("AskUserQuestion", "collapsed"),
];

export const PRESETS: ReadonlyMap<string, PolicySource> = new Map([
  ["default", DEFAULT_SOURCE],
  ["conversation", CONVERSATION_SOURCE],
  ["all", [{ pattern: ANY, level: "collapsed" }]],
]);

export const DEFAULT_POLICY: PresentationPolicy = [DEFAULT_SOURCE];

/** The TUI's own source over the default: a tool call is its header
 *  line. Most calls' bodies are noise while a transcript scrolls by, and
 *  the TUI's user can expand them, which a reader of `prompt` or `tail`
 *  output cannot. Edit follows the rule: its header names the file and
 *  the lines changed, and the diff is reviewed elsewhere. Read-only
 *  tools follow it too, where the default coalesces them: a call's header
 *  says what was looked at. The exceptions: AskUserQuestion is a turn of the
 *  conversation; an Agent call's body is the only account of what its
 *  subagent is doing. */
const TUI_SOURCE: PolicySource = [
  { pattern: { match: "tool", name: undefined }, level: "one-line" },
  tool("AskUserQuestion", "collapsed"),
  tool("Agent", "collapsed"),
];

/** The TUI transcript's policy. */
export const TUI_POLICY: PresentationPolicy = [DEFAULT_SOURCE, TUI_SOURCE];
