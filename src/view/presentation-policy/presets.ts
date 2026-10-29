/** The built-in sources: the default and the presets `--show` names
 *  (docs/specs/presentation-policy/stage-3-policy.md, Presets). */

import type { ElementKind, ExpansionLevel } from "../element-view/index.ts";
import type { PolicyRule, PolicySource, PresentationPolicy } from "./policy.ts";

/** Claude Code's built-in tools without side effects: coalesced in
 *  the default source. Skill/Agent and MCP tools
 *  (`mcp__*`) stay visible: their activity is meaningful (or their effects
 *  unknowable). WebSearch is excluded despite being conceptually read-only:
 *  a network operation heavy enough that its activity stays visible in every
 *  presentation (claude keeps it visible too). ToolSearch stays despite
 *  claude hiding its calls entirely — the fold clause is informative. Bash
 *  stays collapsed (a decided divergence from claude, which folds
 *  read-only-looking commands). Update on drift of the
 *  CLI's tool set. */
export const READ_ONLY_TOOLS: ReadonlySet<string> = new Set([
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

function exact(kind: ElementKind, level: ExpansionLevel): PolicyRule {
  return { pattern: { match: "exact", kind }, level };
}

/** The TUI's levels. */
export const DEFAULT_SOURCE: PolicySource = [
  { pattern: ANY, level: "collapsed" },
  exact({ kind: "prompt" }, "expanded"),
  exact({ kind: "injected" }, "expanded"),
  exact({ kind: "assistantText" }, "expanded"),
  exact({ kind: "thinking" }, "expanded"),
  exact({ kind: "interrupt" }, "one-line"),
  exact({ kind: "control" }, "one-line"),
  { pattern: { match: "family", family: "attachment" }, level: "hidden" },
  exact({ kind: "tool", name: "Edit" }, "expanded"),
  exact({ kind: "tool", name: "Write" }, "collapsed"),
  ...[...READ_ONLY_TOOLS].map((name) =>
    exact({ kind: "tool", name }, "coalesced"),
  ),
];

export const CONVERSATION_SOURCE: PolicySource = [
  { pattern: ANY, level: "hidden" },
  exact({ kind: "prompt" }, "expanded"),
  exact({ kind: "assistantText" }, "expanded"),
  exact({ kind: "compactSummary" }, "collapsed"),
  exact({ kind: "compactBoundary" }, "collapsed"),
  exact({ kind: "interrupt" }, "one-line"),
  exact({ kind: "control" }, "one-line"),
  exact({ kind: "tool", name: "AskUserQuestion" }, "collapsed"),
];

export const PRESETS: ReadonlyMap<string, PolicySource> = new Map([
  ["default", DEFAULT_SOURCE],
  ["conversation", CONVERSATION_SOURCE],
  ["all", [{ pattern: ANY, level: "collapsed" }]],
]);

export const DEFAULT_POLICY: PresentationPolicy = [DEFAULT_SOURCE];
