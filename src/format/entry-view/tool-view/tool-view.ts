/**
 * Per-tool transcript rendering: how each tool's header and body look at
 * each expansion level, and its fold-line contribution. claude-derived code — the views replicate
 * claude 2.1.211's rendering (formats captured by scripts/tui-parity/) and
 * are keyed by the generated input types (generated.ts), so they are updated
 * against fresh captures when the bundled claude version changes. Tools
 * without a view (including MCP and legacy tools of older claude versions)
 * render through defaultToolView, as claude itself does for unknown tools.
 * The session tree shares the views: an entry view's tool-call summary is
 * the view's "one-line" header (src/format/entry-view/entry-view.ts).
 */

import type { RenderToolResult } from "../../render-types.ts";
import type { Style } from "../../style.ts";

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

/** How much of an element is shown. "one-line": the header alone, body
 *  empty by convention (tree rows, the permission dialog). */
export type ExpansionLevel = "one-line" | "collapsed" | "expanded";

/** One block of a tool's body. */
export interface ToolBlock {
  readonly text: string;
  /** "result": a ⤷ block (error-styled for a collapsed error result);
   *  "plain": unstyled, every line hanging (Edit's diff). */
  readonly kind: "result" | "plain";
  /** A user's or assistant's words: sinks never cut its lines, at any
   *  level (the view still chooses what to include). */
  readonly isConversation?: true;
}

export interface ToolRendering {
  readonly header: ToolHeader;
  /** Empty at "one-line". */
  readonly body: readonly ToolBlock[];
  /** Rendering at the next level up would show more; always false at
   *  "expanded". */
  readonly nextLevelShowsMore: boolean;
}

/** What a view needs beyond its arguments: the agent's cwd for path
 *  abbreviation and the `Style` applied last to styled fragments. */
export interface ToolViewContext {
  readonly cwd: string | undefined;
  readonly style: Style;
}

export interface ToolView<A> {
  /** `result` is absent while the call is pending. Given a result at
   *  "one-line", the header summarizes the result, not the call. By
   *  convention each level carries every piece of information the level
   *  below does, not necessarily as a text prefix. */
  render(
    args: A,
    level: ExpansionLevel,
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
  /** Fold-line contribution, e.g. (2) => "read 2 files"; absent → the
   *  generic "used Name N times" clause. */
  foldLabel?(count: number, style: Style): string;
}

/** Claude Code's built-in tools without side effects: the single
 *  classification behind both presentations of read-only activity — the
 *  TUI's thinking+read-only fold (transcript.ts) and the text formatter's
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
