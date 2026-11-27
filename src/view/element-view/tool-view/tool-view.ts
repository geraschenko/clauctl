/**
 * Per-tool rendering: how each tool's call and result look at each
 * expansion level, including its coalesced clause. claude-derived code —
 * the views replicate claude's rendering (formats captured by
 * scripts/tui-parity/) and are keyed by the generated input types
 * (generated.ts), so they are updated against fresh captures when the bundled
 * claude version changes. Tools without a view (including MCP and legacy tools
 * of older claude versions) render through defaultToolView, as claude itself
 * does for unknown tools. Every sink reaches the views through the tool
 * element view (tool-element-view.ts), which joins a call, its result and
 * its hook outputs.
 */

import type { Style } from "../../style/index.ts";
import type { LinesLevel } from "../expansion-level.ts";
import type { CoalescedClause } from "../coalesced-clause.ts";
import type { PresentationContext } from "../presentation-context.ts";
import type { ToolResult } from "../../element/index.ts";

/** Private to tool-view/: the input of `callLines`. */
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
  /** Short result-derived outcome (Edit's `+3 -1`); absent while
   *  pending. Follows the call at one-line only. */
  readonly outcome?: string;
  /** What the arg links to under `hyperlinks`; absent for args that name
   *  no file or page. */
  readonly link?: HeaderLink;
}

/** A header arg's OSC 8 link target: a file by its path, a web page by
 *  its URL. Both come from the untrusted wire payload, so `callLines`
 *  links only an absolute path or an http(s) URL. */
export type HeaderLink =
  | { readonly kind: "file"; readonly path: string }
  | { readonly kind: "web"; readonly url: string };

/** One block of a tool layout rendering's body, named for the part it belongs to:
 *  call detail beneath the call line (Bash's command, Agent's prompt), a
 *  result paragraph (`result`: the first one takes the result's ⤷), or
 *  result detail that never takes it (`resultHang`: Edit's diff). */
export interface ToolBlock {
  readonly text: string;
  readonly part: "call" | "result" | "resultHang";
  /** A user's words (an AskUserQuestion answer): wrapped, never cut. */
  readonly isConversation?: true;
  /** Markdown the view has already sized for its level (a subagent's
   *  report): rendered under the context's markdown theme, not cut by the
   *  layout. Unlike a user's words, the view may shorten or hide it. */
  readonly isMarkdown?: true;
}

/** A tool layout view's rendering at `level`: the header and the body
 *  blocks, before they are laid out as lines. */
export type ToolLayoutRendering =
  | {
      readonly level: "one-line";
      readonly header: ToolHeader;
      readonly nextLevelShowsMore: boolean;
    }
  | {
      readonly level: "collapsed";
      readonly header: ToolHeader;
      readonly body: readonly ToolBlock[];
      readonly nextLevelShowsMore: boolean;
    }
  | {
      readonly level: "expanded";
      readonly header: ToolHeader;
      readonly body: readonly ToolBlock[];
    };

/** What a view needs beyond its arguments: the agent's cwd for path
 *  abbreviation, and the tool's name (its clause's kind and the default
 *  view's phrase). */
export interface ToolViewContext extends PresentationContext {
  readonly cwd: string | undefined;
  readonly toolName: string;
}

/** A tool view as the views write it: the call's header and body blocks
 *  (`render`). */
export interface ToolLayoutView<A> {
  /** The call's clause: amount 1, pending without a result; undefined on
   *  an error result. */
  clause(
    args: A,
    toolName: string,
    result?: ToolResult,
  ): CoalescedClause | undefined;
  /** `result` is absent while the call is pending. By convention each
   *  level carries every piece of information the level below does, not
   *  necessarily as a text prefix. */
  render(
    args: A,
    level: LinesLevel,
    context: ToolViewContext,
    result?: ToolResult,
  ): ToolLayoutRendering;
  readonly hiddenWhilePending?: true;
}

/** A result part: paragraphs behind one ⤷, which the first paragraph
 *  takes when it is a `result` one; the rest hang beneath it. */
export interface ResultPartRendering {
  readonly level: Exclude<LinesLevel, "one-line">;
  readonly paragraphs: readonly ResultParagraph[];
  readonly nextLevelShowsMore: boolean;
}

export interface ResultParagraph {
  readonly part: "result" | "resultHang";
  readonly lines: readonly string[];
  /** A user's words (an AskUserQuestion answer): never cut. */
  readonly isConversation?: true;
}

/** A call's lines, without the expand hint. `nextLevelShowsMore`: the
 *  next level shows more, or the lines cut. */
export interface CallLines {
  readonly lines: readonly string[];
  readonly nextLevelShowsMore: boolean;
}

export interface ToolView<A> {
  /** As `ToolLayoutView.clause`. */
  clause(
    args: A,
    toolName: string,
    result?: ToolResult,
  ): CoalescedClause | undefined;
  /** The call: at one-line `Name(arg) → outcome`; above it the call's
   *  lines and its call detail. */
  render(
    args: A,
    level: LinesLevel,
    context: ToolViewContext,
    result?: ToolResult,
  ): CallLines;
  /** The result's paragraphs above one-line, without a gutter, laid out
   *  at `context.width`. */
  renderResult(
    args: A,
    result: ToolResult,
    level: Exclude<LinesLevel, "one-line">,
    context: ToolViewContext,
  ): ResultPartRendering;
  /** The call's argument as the permission dialog presents it, paths
   *  relative to `cwd`. */
  callArg(args: A, cwd: string | undefined): string | undefined;
  /** The TUI shows nothing for the call while pending (a dialog presents
   *  it); `format` and the tree ignore this. */
  readonly hiddenWhilePending?: true;
}

/** A tool's clause phrases: the settled one past tense (`read 2 files`),
 *  the pending one present (`reading 2 files`). */
export interface ToolPhrases {
  readonly settled: (count: number, style: Style) => string;
  readonly pending: (count: number, style: Style) => string;
}
