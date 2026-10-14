/**
 * Per-tool transcript rendering: how each tool's header and body look at
 * each expansion level, including its coalesced clause. claude-derived code — the views replicate
 * claude 2.1.211's rendering (formats captured by scripts/tui-parity/) and
 * are keyed by the generated input types (generated.ts), so they are updated
 * against fresh captures when the bundled claude version changes. Tools
 * without a view (including MCP and legacy tools of older claude versions)
 * render through defaultToolView, as claude itself does for unknown tools.
 * The session tree shares the views: an entry view's tool-call summary is
 * the view's "one-line" header (src/view/entry-view/entry-view.ts).
 */

import type { RenderToolResult } from "../../render-types.ts";
import type { Style } from "../../style.ts";
import type { ShownLevel } from "../expansion-level.ts";
import type { ViewRendering } from "../view-rendering.ts";

export interface ToolHeader {
  /** This call's name where it differs from the tool name (WebSearch →
   *  "Web Search", AskUserQuestion → "AskUserQuestion, user answered"). */
  readonly name?: string;
  /** The call's purpose in words (Bash `description`); absent for tools
   *  without one. */
  readonly description?: string;
  /** The one argument that identifies the call (Bash command, Read path);
   *  absent when the tool has none. */
  readonly arg?: string;
  /** Short result-derived outcome (Edit's `+3 -1`, `error: <first line>`);
   *  absent while pending. One-line renderings show it; the TUI header
   *  does not yet. */
  readonly outcome?: string;
}

export type ToolRendering = ViewRendering<ToolHeader>;

/** What a view needs beyond its arguments: the agent's cwd for path
 *  abbreviation and the `Style` applied last to styled fragments. */
export interface ToolViewContext {
  readonly cwd: string | undefined;
  readonly style: Style;
  /** The tool's name: its clause's kind and the default view's phrase. */
  readonly toolName: string;
}

export interface ToolView<A> {
  /** `result` is absent while the call is pending. Given a result at
   *  "one-line", the header summarizes the result, not the call. By
   *  convention each level carries every piece of information the level
   *  below does, not necessarily as a text prefix. */
  render(
    args: A,
    level: ShownLevel,
    context: ToolViewContext,
    result?: RenderToolResult,
  ): ToolRendering;
  /** The TUI shows nothing for the call while pending (a dialog presents
   *  it); `format` and the tree ignore this. */
  readonly hiddenWhilePending?: true;
  /** Absolute path the header arg refers to; rendered as an OSC 8 file
   *  link when pi-tui's capability detection positively identifies a
   *  hyperlink-capable terminal (and the arg fits on a single header
   *  line). Undefined/absent → plain text. */
  headerLink?(args: A): string | undefined;
}

/** Claude Code's built-in tools without side effects: the single
 *  classification behind both presentations of read-only activity — the
 *  TUI's coalesced runs (transcript-levels.ts) and the text formatter's
 *  coalesced runs (src/format/messages.ts). Skill/Agent and MCP tools
 *  (`mcp__*`) stay visible: their activity is meaningful (or their effects
 *  unknowable). WebSearch is excluded despite being conceptually read-only:
 *  a network operation heavy enough that its activity stays visible in both
 *  presentations (claude keeps it visible too). ToolSearch stays despite
 *  claude hiding its calls entirely — the fold clause is informative. Bash
 *  is handled separately by each consumer (the formatter coalesces it with
 *  visible commands; the TUI never folds it — decided divergence from
 *  claude, which folds read-only-looking commands). Update on drift of the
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
