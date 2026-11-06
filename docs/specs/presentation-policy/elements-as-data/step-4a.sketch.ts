// Usage sketch for step 4a of docs/specs/presentation-policy/
// elements-as-data.md (spec: elements-as-data/step-4a.md): a rendering is
// finished text. Every formatting decision (look, wrap, cut, style,
// markdown, link, the expand hint) is the view's, from its
// PresentationContext; sinks place lines (the gutter glyph, indent, order,
// run merging). Not compiled; implementation makes it real.
//
// FRICTION LIST (each awkward call site, with its answer)
//
// F1. The TUI drew a call claude's way (`▸ Bash(ls -la)`), `format` and the
//     tree bracketed it (`[Bash: ls -la]`). Answer: one look everywhere,
//     the TUI's (Anton).
// F2. The TUI wrapped the call line to at most 2 lines (`…)` when cut);
//     `format` cut it to one. Answer: the view wraps or cuts to `width`,
//     the same rule for every sink. One-line cuts to one line; only the
//     higher levels wrap the call line (Anton: one-line means one line,
//     which runs and tree rows rely on).
// F3. The OSC 8 link and the expand hint went on the header line in the
//     TUI. Answer: `hyperlinks` and `expandHint` are context fields; the
//     link target is `ToolHeader.link` (`ToolView.headerLink` goes), and
//     the view appends the hint to its last line when the next level shows
//     more or it cut. `nextLevelShowsMore` goes: the hint was its only
//     reader.
// F4. `ViewBlock` (`kind`, `isConversation`) let sinks style, prefix
//     (`⤷`), indent and cut after `render`. Answer: the view does all of
//     it, so `ViewBlock` goes; a rendering holds lines.
// F5. Markdown: the TUI rendered assistant text with pi-tui's `Markdown`;
//     `format` printed it raw. Answer: `markdownTheme` in the context
//     (undefined: raw); src/view/style/markdown.ts is the only importer of
//     pi-tui's `Markdown`, and the theme moves there from tui/theme.ts.
// F6. Readers of `renderingHeader`/`renderingBody` and of `renderingLines`.
//     Answer: they read `rendering.lines`; the helpers go.
// F7. The tree row: the row's text is the first line, the rest nests
//     verbatim. The view renders at the tree's text width less the
//     nesting indent (as `rowMessage` does today).
// F8. Joining a call and its result (`renderTool`) when one declined to a
//     higher level. Answer: the joined rendering takes the higher level.
// F9. Width changes: the TUI re-renders each element on a new width
//     (markdown included), as pi's `Markdown` component did; components
//     cache per width (CachedLinesComponent already does).
// F10. The gutter glyph (`▸` coloured by the result's state, `●`, `❯`)
//     would print twice in the tree, which has its own glyph column.
//     Answer: every sink places its own gutter and renders the view at
//     its width less the gutter; views never draw one (Anton). `format
//     messages` has none (its speaker blocks name the speaker).
// F11. Plain output has no colour to tell success from error. Answer: at
//     one-line the outcome follows the call: `Edit(a.ts) → +3 -1`,
//     `Read(x) → error` (Anton). Above one-line the ⤷ lines carry it.
// F12. `⤷` drawn by `renderResult` would print twice on a standalone
//     result row (the tree's ⤷ column). Answer: `⤷` is the result's
//     gutter. `renderResult` returns the result's text; `renderTool`, as
//     the result's sink, renders it at `width - 3` and places `⤷  `
//     (`✗  ` for an error result below expanded) on the first line and
//     hangs the rest by 3; the same for each hook output, grey (Anton).
//     Behind the TUI's 2-column gutter indent that is today's `  ⤷  `
//     and 5-column hang.
// F13. The permission dialog read `renderingHeader(…)?.arg`. Answer:
//     `ToolView.callArg(args)` (Anton).
// F14. The TUI's tool component called `ToolView.render` itself and held
//     hook contexts as display strings. Answer: it holds a `ToolElement`
//     (call, result, `HookOutput`s) and renders it with `elementView`
//     (Anton), so `renderTool` stays the only join.
// F15. The expand hint across a join: the TUI drew one hint at the end
//     of a tool when the call line was cut or any part would show more;
//     `renderTool` can't tell that from the parts' lines. Answer: the
//     parts return the element-view-private `PartRendering`; `renderTool`
//     appends one hint at the end (Anton, option (a)).

import type { MarkdownTheme } from "@earendil-works/pi-tui";
import type { CoalescedClause } from "../../../../src/view/element-view/view-rendering.ts";
import type { ShownLevel } from "../../../../src/view/element-view/expansion-level.ts";
import type {
  ToolElement,
  ToolResult,
} from "../../../../src/view/element/index.ts";
import type { Style } from "../../../../src/view/style/index.ts";

// --- Types --------------------------------------------------------------

/** An element view's rendering at `level` (the level asked for, or a
 *  higher one when the view declines): finished lines, without a gutter.
 *  A summary (a call's line, `Thought for N tokens`) is the first line;
 *  the stop mark begins it. */
export type ViewRendering =
  | { readonly level: "coalesced"; readonly coalescedClause: CoalescedClause }
  | { readonly level: "one-line"; readonly lines: readonly [string] }
  | {
      readonly level: "collapsed" | "expanded";
      readonly lines: readonly string[];
    };

/** What a presentation decides about rendering besides the level. */
export interface PresentationContext {
  readonly style: Style;
  /** Columns left after the sink's gutter; views wrap or cut every line
   *  to it. */
  readonly width: number;
  /** Render markdown with it (the TUI); undefined prints it raw. */
  readonly markdownTheme: MarkdownTheme | undefined;
  /** OSC 8 links on a call's path (the TUI on a capable terminal). */
  readonly hyperlinks: boolean;
  /** Appended to the last line when the next level shows more or the
   *  view cut (the TUI's `ctrl+o to expand`); absent elsewhere. */
  readonly expandHint?: string;
}

export interface ToolViewContext extends PresentationContext {
  readonly cwd: string | undefined;
  readonly toolName: string;
}

/** Private to tool-view/: the input to `callLines`. */
export interface ToolHeader {
  readonly stopMark?: string;
  readonly name?: string;
  readonly description?: string;
  readonly arg?: string;
  /** Follows the call at one-line only. */
  readonly outcome?: string;
  /** An absolute path the arg links to under `hyperlinks`. */
  readonly link?: string;
}

/** tool-view/call-lines.ts: the call in claude's look, `Name(arg)`, after
 *  the gutter. One-line: one line, `→ outcome` after it, cut to width.
 *  Collapsed: wrapped to 2 lines, `…)` when cut. Expanded: in full. A
 *  description takes the parentheses and the arg follows on its own
 *  line, above one-line. */
export declare function callLines(
  header: ToolHeader,
  level: Exclude<ShownLevel, "coalesced">,
  context: ToolViewContext,
  isError: boolean,
): readonly string[];

/** Element-view-private: a part `renderTool` joins (the call, the
 *  result, a hook output), rendered without the expand hint.
 *  `nextLevelShowsMore`: the next level shows more, or the part cut. */
export interface PartRendering {
  readonly rendering: ViewRendering;
  readonly nextLevelShowsMore: boolean;
}

export interface ToolView<A> {
  /** The call. `result` is passed only at coalesced and one-line (the
   *  outcome after the call: `Edit(a.ts) → +3 -1`). */
  render(
    args: A,
    level: ShownLevel,
    context: ToolViewContext,
    result?: ToolResult,
  ): PartRendering;
  /** The result's text, without its call and without a gutter. Default:
   *  at one-line the call's one-line rendering with the result (the
   *  tree's result row), above it the result's summary or text. */
  renderResult?(
    args: A,
    result: ToolResult,
    level: ShownLevel,
    context: ToolViewContext,
  ): PartRendering;
  /** The call's argument as the permission dialog presents it. */
  callArg(args: A): string | undefined;
  readonly hiddenWhilePending?: true;
}

// --- Call sites ---------------------------------------------------------

declare function toolViewFor(name: string): ToolView<unknown>;
declare function resultRendering(
  view: ToolView<unknown>,
  args: unknown,
  result: ToolResult,
  level: ShownLevel,
  context: ToolViewContext,
): PartRendering;
declare function toolViewContextOf(
  element: ToolElement,
  presentationContext: PresentationContext,
): ToolViewContext;

/** Columns a result gutter (`⤷  `) takes. */
const RESULT_GUTTER_WIDTH = 3;

/** tool-element-view.ts: the only place a call and its result join. */
export function renderTool(
  element: ToolElement,
  level: ShownLevel,
  presentationContext: PresentationContext,
): ViewRendering {
  const context = toolViewContextOf(element, presentationContext);
  const view = toolViewFor(element.call.name);
  const { result } = element;
  if (result === undefined || level === "coalesced" || level === "one-line") {
    return withHint(
      view.render(element.call.input, level, context, result),
      context,
    );
  }
  const call = view.render(element.call.input, level, context);
  const ofResult = resultRendering(view, element.call.input, result, level, {
    ...context,
    width: context.width - RESULT_GUTTER_WIDTH,
  });
  // F8, F12, F15; each hook output follows behind a grey ⤷ gutter.
  return joinedRendering(
    call,
    ofResult,
    result.isError && level !== "expanded" ? "errorResult" : "result",
    context,
  );
}

/** The call's lines, then the result's behind its gutter: the glyph on
 *  the first line, 3 columns of hang on the rest; at the higher level;
 *  the hint at the end when either part shows more. */
declare function joinedRendering(
  call: PartRendering,
  result: PartRendering,
  resultGlyph: "result" | "errorResult",
  context: ToolViewContext,
): ViewRendering;
/** The rendering with `context.expandHint` on its last line when the
 *  part shows more. */
declare function withHint(
  part: PartRendering,
  context: PresentationContext,
): ViewRendering;

/** tree-lines.ts, F7. */
export function treeRow(rendering: ViewRendering): {
  readonly rowText: string;
  readonly nested: readonly string[];
} {
  const [rowText = "", ...nested] =
    rendering.level === "coalesced" ? [] : rendering.lines;
  return { rowText: rowText === "" ? "(no content)" : rowText, nested };
}

/** permission-views.ts, F13. */
export function permissionArg(toolName: string, args: unknown): string {
  return toolViewFor(toolName).callArg(args) ?? "";
}
