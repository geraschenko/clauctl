/**
 * Per-tool transcript rendering: how each tool's header, body (collapsed
 * and expanded), and fold-line contribution look. claude-derived code — the views replicate
 * claude 2.1.211's rendering (formats captured by scripts/tui-parity/) and
 * are keyed by the generated input types (generated.ts), so they are updated
 * against fresh captures when the bundled claude version changes. Tools
 * without a view (including MCP and legacy tools of older claude versions)
 * render through defaultToolView, as claude itself does for unknown tools.
 * The session tree shares the views: an entry view's tool-call summary is
 * the view's header (src/format/entry-view/entry-view.ts).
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
  /** Short result-derived outcome (Edit's `+3 -1`); absent while pending.
   *  One-line renderings show it; the TUI header does not yet. */
  readonly outcome?: string;
}

/** The two levels at which a tool's body renders. */
// TDC: is there a better name for this? Maybe "DetailLevel" or "ExpansionLevel"? It seems like the header should be affected by this as well as the body.
export type BodyLevel = "collapsed" | "expanded";

/** One block of a tool's body. */
export interface ToolBlock {
  readonly text: string;
  /** "result": a ⤷ block (error-styled for a collapsed error result);
   *  "plain": unstyled, every line hanging (Edit's diff). */
  readonly kind: "result" | "plain";
}

/** What a view needs beyond its arguments: the agent's cwd for path
 *  abbreviation, the `Style` applied last to styled fragments, and the
 *  hint telling the user how to expand a collapsed body. */
export interface ToolViewContext {
  readonly cwd: string | undefined;
  readonly style: Style;
  /** "(ctrl+o to expand)", built by the TUI from its `app.tools.expand`
   *  binding; absent outside the TUI and when unbound. */
  // TDC: if we can avoid passing this in, instead tacking it on the end in the TUI code, that'd be better. See other comments.
  readonly expandHint?: string;
}

export interface ToolView<A> {
  /** `result` is absent while the call is pending. The header is the same
   *  at every body level. */
  header(
    args: A,
    context: ToolViewContext,
    result?: RenderToolResult,
  ): ToolHeader;
  /** The TUI shows nothing for the call while pending (a dialog presents
   *  it); `format` and the tree ignore this. */
  readonly hiddenWhilePending?: true;
  /** Absolute path the header arg refers to; rendered as an OSC 8 file
   *  link when pi-tui's capability detection positively identifies a
   *  hyperlink-capable terminal (and the arg fits on a single header
   *  line). Undefined/absent → plain text. */
  headerLink?(args: A): string | undefined;
  /** The blocks under the header; `result` is absent while pending. By
   *  convention "expanded" carries every piece of information "collapsed"
   *  does, not necessarily as a text prefix. Views wanting the generic
   *  forms delegate to `defaultToolView.body`. */
  body(
    args: A,
    level: BodyLevel,
    context: ToolViewContext,
    result?: RenderToolResult,
  ): ToolBlock[];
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
