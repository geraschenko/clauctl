/**
 * Per-tool transcript rendering: how each tool's header and body look at
 * each expansion level, including its coalesced clause. claude-derived code — the views replicate
 * claude 2.1.211's rendering (formats captured by scripts/tui-parity/) and
 * are keyed by the generated input types (generated.ts), so they are updated
 * against fresh captures when the bundled claude version changes. Tools
 * without a view (including MCP and legacy tools of older claude versions)
 * render through defaultToolView, as claude itself does for unknown tools.
 * The session tree shares the views: an entry view's tool-call summary is
 * the view's "one-line" header (src/view/entry-view/).
 */

import type { Style } from "../../style/index.ts";
import type { ShownLevel } from "../expansion-level.ts";
import type { ViewRendering } from "../view-rendering.ts";
import type { ToolResult } from "../../element/index.ts";

export interface ToolHeader {
  /** The abnormal stop of the message that made the call (`[max_tokens]`,
   *  styled): printed first, never cut. */
  readonly stopMark?: string;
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
    result?: ToolResult,
  ): ToolRendering;
  /** The result shown apart from its call, without repeating the call.
   *  Default: the call's rendering with the result, keeping only its
   *  result blocks (element-view.ts). */
  renderResult?(
    args: A,
    result: ToolResult,
    level: ShownLevel,
    context: ToolViewContext,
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

/** A tool's clause phrases: the settled one past tense (`read 2 files`),
 *  the pending one present (`reading 2 files`). */
export interface ToolPhrases {
  readonly settled: (count: number, style: Style) => string;
  readonly pending: (count: number, style: Style) => string;
}
