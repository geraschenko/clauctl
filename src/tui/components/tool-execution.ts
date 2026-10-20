// pi-inspired (formerly a verbatim port of pi coding-agent's
// tool-execution.ts; taken out of scripts/update-ports.sh when it stopped
// tracking pi's layout). Renders claude 2.1.211's transcript layout —
//
//   ▸ Name(arg)                header wrapped to ≤2 lines, "…)" truncated
//     ⤷  summary               the tool view's collapsed text
//
// or, for a call with a description (Bash), the description in the header
// and the arg as one truncated line beneath it —
//
//   ▸ Bash(description)
//         command
//     ⤷  N lines (ctrl+o to expand)
//
// with colors/formats captured by scripts/tui-parity/ (claude-derived:
// update against fresh captures on claude version bumps), except the
// glyphs (claude draws `●` and `⎿ `+nbsp; ours come from glyphs.ts so the
// transcript and the session tree agree), the two-line Bash header and
// the collapse rule — decided divergences, see docs/specs/
// tree-presentation.md and docs/specs/tui-rendering-parity.md. The body is
// the view's blocks at the toggle's level: ⤷ blocks, and plain blocks (the
// Edit diff) hanging beneath them, as claude renders them. Expanded also
// shows the nested subagent transcript, which stays hidden while collapsed
// behind the "(ctrl+o to expand)" hint line (the key from the keybindings). pi lineage: the
// Component/Container shapes and truncateToVisualLines.

import { isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";
import {
  type Component,
  Container,
  getCapabilities,
  hyperlink,
  sliceByColumn,
  truncateToWidth,
  visibleWidth,
} from "@earendil-works/pi-tui";
import { truncateToVisualLines } from "@earendil-works/pi-coding-agent";
import { oneLinePrefix } from "../../core/generated/text.ts";
import { ANSI_STYLE, PLAIN_STYLE, type Style } from "../../view/style.ts";
import type { RenderToolResult } from "../../view/render-types.ts";
import {
  TOOL_CALL_GLYPH,
  TOOL_RESULT_ERROR_GLYPH,
  TOOL_RESULT_GLYPH,
} from "../../view/glyphs.ts";
import { keyHint } from "../keybindings.ts";
import { CachedLinesComponent } from "./cached-lines.ts";
import { hintFits, withExpandHint } from "./expand-hint-line.ts";
import {
  renderingBody,
  toolViewFor,
  type CoalescedClause,
  type ExpansionLevel,
  type ShownLevel,
  type ViewBlock,
  type ToolHeader,
  type ToolView,
  type ToolViewContext,
} from "../../view/element-view/index.ts";

const HEADER_MAX_LINES = 2;
/** Continuation indent of a wrapped header ("▸ Bash(…" second line) and
 *  of the arg line under a description header. */
const HEADER_CONTINUATION_INDENT = 6;
/** Result lines after the first hang under the summary text, past the
 *  RESULT_PREFIX columns. */
const RESULT_CONTINUATION_INDENT = 5;

/**
 * Word-wrap `text` (claude's header wrap: break at embedded newlines and
 * whitespace, hard-break overlong words) into at most `maxLines` visual
 * lines; `truncated` reports whether content remains beyond them.
 */
export function wrapHeaderArg(
  text: string,
  firstCapacity: number,
  continuationCapacity: number,
  maxLines: number,
): { lines: string[]; truncated: boolean } {
  const lines: string[] = [];
  let current = "";
  const push = (): boolean => {
    if (lines.length === maxLines) {
      return false;
    }
    lines.push(current);
    current = "";
    return true;
  };
  const capacity = (): number =>
    Math.max(1, lines.length === 0 ? firstCapacity : continuationCapacity);
  for (const [index, sourceLine] of text.split("\n").entries()) {
    if (index > 0 && !push()) {
      return { lines, truncated: true };
    }
    for (const word of sourceLine.split(" ")) {
      let rest = word;
      for (;;) {
        const cap = capacity();
        const candidate = current === "" ? rest : `${current} ${rest}`;
        if (visibleWidth(candidate) <= cap) {
          current = candidate;
          break;
        }
        if (current === "") {
          // A word longer than the whole line: hard-break it at a grapheme
          // boundary, at least one grapheme so a too-wide one still moves on.
          const fitted = sliceByColumn(rest, 0, cap, true);
          current =
            fitted === ""
              ? ([
                  ...new Intl.Segmenter(undefined, {
                    granularity: "grapheme",
                  }).segment(rest),
                ][0]?.segment ?? "")
              : fitted;
          rest = rest.slice(current.length);
        }
        // Flush the full line; the loop retries `rest` on the next one.
        if (!push()) {
          return { lines, truncated: true };
        }
      }
    }
  }
  if (current !== "" && !push()) {
    return { lines, truncated: true };
  }
  return { lines, truncated: false };
}

export class ToolExecutionComponent extends CachedLinesComponent {
  private readonly subagentContainer = new Container();
  readonly toolName: string;
  private readonly args: unknown;
  private readonly cwd: string | undefined;
  private readonly view: ToolView<unknown>;
  private expansionLevel: ExpansionLevel = "collapsed";
  private result?: RenderToolResult;
  private readonly hookContexts: string[] = [];

  constructor(toolName: string, args: unknown, cwd: string | undefined) {
    super();
    this.toolName = toolName;
    this.args = args;
    this.cwd = cwd;
    this.view = toolViewFor(toolName);
  }

  updateResult(result: RenderToolResult): void {
    this.result = result;
  }

  setExpansionLevel(level: ExpansionLevel): void {
    this.expansionLevel = level;
  }

  /** Show context a hook handed the agent with this tool's result, under
   *  the result. */
  addHookContext(text: string): void {
    this.hookContexts.push(text);
  }

  /** Nest a subagent-produced component under this tool. */
  addSubagentChild(component: Component): void {
    this.subagentContainer.addChild(component);
  }

  /** Nest `component` ahead of `sibling` (a finalized block ahead of the
   *  stream still rendering the rest of its message); appended when
   *  `sibling` is not nested here. */
  addSubagentChildBefore(component: Component, sibling: Component): void {
    const index = this.subagentContainer.children.indexOf(sibling);
    if (index === -1) {
      this.subagentContainer.addChild(component);
    } else {
      this.subagentContainer.children.splice(index, 0, component);
    }
  }

  override invalidate(): void {
    super.invalidate();
    this.subagentContainer.invalidate();
  }

  protected cacheKey(): readonly unknown[] {
    return [
      this.expansionLevel,
      this.result,
      this.hookContexts.length,
      keyHint("app.tools.expand", "to expand"),
    ];
  }

  /** The level the view renders at: hook context (usually what the user
   *  typed approving or rejecting the call) is always shown, so its tool
   *  never coalesces. */
  private shownLevel(): ShownLevel | undefined {
    if (this.expansionLevel === "hidden") {
      return undefined;
    }
    return this.expansionLevel === "coalesced" && this.hookContexts.length > 0
      ? "collapsed"
      : this.expansionLevel;
  }

  private viewContext(): ToolViewContext {
    return { cwd: this.cwd, style: ANSI_STYLE, toolName: this.toolName };
  }

  /** The call's clause in a coalesced run: `[]` when hidden; undefined
   *  when it stands alone (not coalesced, which includes hook context;
   *  pending under hiddenWhilePending; or the view declines). */
  coalescedClauses(): readonly CoalescedClause[] | undefined {
    const level = this.shownLevel();
    if (level === undefined) {
      return [];
    }
    if (
      level !== "coalesced" ||
      (this.result === undefined && this.view.hiddenWhilePending)
    ) {
      return undefined;
    }
    const rendering = this.view.render(
      this.args,
      level,
      this.viewContext(),
      this.result,
    );
    return rendering.level === "coalesced"
      ? [rendering.coalescedClause]
      : undefined;
  }

  protected computeLines(width: number): string[] {
    const level = this.shownLevel();
    if (
      level === undefined ||
      (this.result === undefined && this.view.hiddenWhilePending)
    ) {
      return [];
    }
    const rendering = this.view.render(
      this.args,
      level,
      this.viewContext(),
      this.result,
    );
    // A clause draws in its run's line (coalescedClauses), not here.
    if (rendering.level === "coalesced") {
      return [];
    }
    const { header } = rendering;
    const body = renderingBody(rendering);
    const drawnHeader = this.headerLines(header, width);
    let headerLines = drawnHeader.lines;
    let bodyLines: string[] = [];
    let didCut = drawnHeader.didCut;
    for (const block of body) {
      const drawnBlock = this.blockLines(block, width);
      bodyLines.push(...drawnBlock.lines);
      didCut ||= drawnBlock.didCut;
    }
    if (
      rendering.level !== "expanded" &&
      (rendering.nextLevelShowsMore || didCut)
    ) {
      const hint = keyHint("app.tools.expand", "to expand");
      const lastBlock = body.at(-1);
      if (lastBlock === undefined) {
        headerLines = withExpandHint(headerLines, hint, width, true);
      } else {
        bodyLines = withExpandHint(
          bodyLines,
          hint,
          width,
          lastBlock.isConversation !== true,
          " ".repeat(RESULT_CONTINUATION_INDENT),
        );
      }
    }
    return [
      "",
      ...headerLines,
      ...bodyLines,
      ...this.hookContexts.flatMap(
        (text) => resultBlockLines(text, width, HOOK_CONTEXT_BLOCK_STYLE).lines,
      ),
    ];
  }

  /** Subagent lines are appended live, outside the cache: a streaming
   *  subagent mutates subagentContainer without notifying this component
   *  (its children are themselves caching components). */
  override render(width: number): string[] {
    const ownLines = super.render(width);
    if (
      this.expansionLevel === "hidden" ||
      this.subagentContainer.children.length === 0
    ) {
      return ownLines;
    }
    if (this.expansionLevel !== "expanded") {
      const hint = keyHint("app.tools.expand", "to expand");
      return hint === undefined || !hintFits(hint, width - 2)
        ? ownLines
        : [...ownLines, ANSI_STYLE.grey(`  ${hint}`)];
    }
    return [
      ...ownLines,
      ...this.subagentContainer
        .render(Math.max(1, width - 2))
        .map((line) => `  ${line}`),
    ];
  }

  /** `didCut`: header text was lost to the width or the line limit. */
  private headerLines(header: ToolHeader, width: number): BlockLines {
    const name = header.name ?? this.toolName;
    if (header.description !== undefined) {
      const wrapped = this.wrappedHeaderLines(name, header.description, width);
      if (header.arg === undefined) {
        return { lines: wrapped.lines, didCut: wrapped.truncated };
      }
      const argCapacity = Math.max(0, width - HEADER_CONTINUATION_INDENT);
      const argLine = truncateToWidth(
        oneLinePrefix(header.arg, argCapacity),
        argCapacity,
        "…",
      );
      return {
        lines: [
          ...wrapped.lines,
          " ".repeat(HEADER_CONTINUATION_INDENT) + argLine,
        ],
        didCut: wrapped.truncated || argLine !== header.arg,
      };
    }
    const arg = header.arg;
    if (arg === undefined) {
      return { lines: [this.headerPrefix(ANSI_STYLE, name)], didCut: false };
    }
    const wrapped = this.wrappedHeaderLines(name, arg, width);
    // OSC 8 file link around the arg, like claude — only when the arg fits
    // untouched on a single line (wrapHeaderArg's width math and the "…)"
    // truncation slice both assume no escape bytes in the line). The wire
    // payload is untrusted: a non-absolute target or control bytes in the
    // displayed arg (which would land inside the link text) fall back to
    // plain rendering.
    const linkPath = this.view.headerLink?.(this.args);
    // eslint-disable-next-line no-control-regex
    const argHasControlChars = /[\u0000-\u001f\u007f-\u009f]/u.test(arg);
    if (
      linkPath !== undefined &&
      isAbsolute(linkPath) &&
      getCapabilities().hyperlinks &&
      wrapped.fitsOnOneLine &&
      !argHasControlChars
    ) {
      return {
        lines: [
          `${this.headerPrefix(ANSI_STYLE, name)}(${hyperlink(arg, pathToFileURL(linkPath).href)})`,
        ],
        didCut: false,
      };
    }
    return { lines: wrapped.lines, didCut: wrapped.truncated };
  }

  /** `▸ Name`: the glyph in the result state's color (pending grey), the
   *  name bold; `PLAIN_STYLE` gives the width the styled prefix occupies. */
  private headerPrefix(style: Style, name: string): string {
    const glyphColor =
      this.result === undefined
        ? style.grey
        : this.result.isError
          ? style.error
          : style.success;
    return `${glyphColor(TOOL_CALL_GLYPH)} ${style.bold(name)}`;
  }

  /** `▸ Name(text)` wrapped — collapsed to HEADER_MAX_LINES, "…)"-truncated
   *  past them; expanded in full. `fitsOnOneLine` when `(text)` came
   *  through untouched. */
  private wrappedHeaderLines(
    name: string,
    text: string,
    width: number,
  ): { lines: string[]; fitsOnOneLine: boolean; truncated: boolean } {
    const prefixWidth = visibleWidth(this.headerPrefix(PLAIN_STYLE, name));
    const wrapped = wrapHeaderArg(
      `(${text})`,
      width - prefixWidth,
      width - HEADER_CONTINUATION_INDENT,
      this.expansionLevel === "expanded" ? Infinity : HEADER_MAX_LINES,
    );
    // A single untruncated line is the input unchanged: the leading "("
    // keeps the first word non-empty, so wrapHeaderArg rejoins every
    // following word (empty ones included) with the space it split on.
    const fitsOnOneLine = !wrapped.truncated && wrapped.lines.length === 1;
    const lines = wrapped.lines.map((line, index) =>
      index === 0
        ? `${this.headerPrefix(ANSI_STYLE, name)}${line}`
        : `${" ".repeat(HEADER_CONTINUATION_INDENT)}${line}`,
    );
    if (wrapped.truncated) {
      // Truncation implies the max-line count was reached, so the last line
      // is always an unstyled continuation line — safe to slice by column.
      const last = lines.length - 1;
      lines[last] =
        `${sliceByColumn(lines[last]!, 0, Math.max(0, width - 2), true)}…)`;
    }
    return { lines, fitsOnOneLine, truncated: wrapped.truncated };
  }

  /** A result block is error-styled for an error result while collapsed
   *  (claude styles only the collapsed summary); a plain block hangs.
   *  Collapsed, lines are cut to the width, except conversation text. */
  private blockLines(block: ViewBlock, width: number): BlockLines {
    const layout =
      this.expansionLevel === "expanded" || block.isConversation === true
        ? "wrap"
        : "truncate";
    if (block.kind === "plain") {
      return resultBlockLines(block.text, width, undefined, layout);
    }
    const style =
      this.result?.isError === true && this.expansionLevel !== "expanded"
        ? ERROR_RESULT_BLOCK_STYLE
        : RESULT_BLOCK_STYLE;
    return resultBlockLines(block.text, width, style, layout);
  }
}

type TextStyle = (text: string) => string;

/** How a ⤷-block is drawn: its glyph, the glyph's color, the text's. */
export interface ResultBlockStyle {
  readonly glyph: string;
  readonly glyphColor: TextStyle;
  readonly textColor: TextStyle;
}

/** Claude's result block: grey `⤷`, the text in the terminal's default. */
export const RESULT_BLOCK_STYLE: ResultBlockStyle = {
  glyph: TOOL_RESULT_GLYPH,
  glyphColor: ANSI_STYLE.grey,
  textColor: (text) => text,
};

/** Claude's failed-result block: `✗` and the summary both in error red. */
export const ERROR_RESULT_BLOCK_STYLE: ResultBlockStyle = {
  glyph: TOOL_RESULT_ERROR_GLYPH,
  glyphColor: ANSI_STYLE.error,
  textColor: ANSI_STYLE.error,
};

/** Hook context under a tool's result: the result glyph, the text grey. */
const HOOK_CONTEXT_BLOCK_STYLE: ResultBlockStyle = {
  glyph: TOOL_RESULT_GLYPH,
  glyphColor: ANSI_STYLE.grey,
  textColor: ANSI_STYLE.grey,
};

/** A ⤷-block: `text` wrapped to the result capacity, the first line after
 *  the `  ⤷  ` prefix (an empty text still shows it), the rest hanging at
 *  RESULT_CONTINUATION_INDENT. An undefined style draws no glyph — every
 *  line hangs, claude's placement of an Edit diff. Shared with the
 *  local-command blocks. */
export function resultBlockLines(
  text: string,
  width: number,
  style: ResultBlockStyle | undefined,
  layout: "wrap" | "truncate" = "wrap",
): BlockLines {
  const capacity = Math.max(1, width - RESULT_CONTINUATION_INDENT);
  let didCut = false;
  // A source line's wrapped continuations keep its leading whitespace, so
  // indented text (an AskUserQuestion note under its answer) stays aligned.
  const visualLines = text.split("\n").flatMap((sourceLine) => {
    const leading = /^[ \t]*/.exec(sourceLine)?.[0] ?? "";
    const hanging = leading.length < capacity / 2 ? leading : "";
    if (layout === "truncate") {
      const room = capacity - hanging.length;
      const rest = sourceLine.slice(hanging.length);
      if (visibleWidth(rest) <= room) {
        return [hanging + rest];
      }
      didCut = true;
      return [hanging + truncateToWidth(rest, room, "…")];
    }
    const wrapped = truncateToVisualLines(
      sourceLine.slice(hanging.length),
      Number.MAX_SAFE_INTEGER,
      capacity - hanging.length,
      0,
    ).visualLines;
    // Wrapping pads to the width; unpadded, an expand hint fits beside it.
    return (wrapped.length === 0 ? [""] : wrapped).map(
      (line) => hanging + line.trimEnd(),
    );
  });
  const indent = " ".repeat(RESULT_CONTINUATION_INDENT);
  if (style === undefined) {
    return { lines: visualLines.map((line) => indent + line), didCut };
  }
  const lines = visualLines.length === 0 ? [""] : visualLines;
  return {
    lines: lines.map((line, index) =>
      index === 0
        ? style.glyphColor(`  ${style.glyph}  `) + style.textColor(line)
        : indent + style.textColor(line),
    ),
    didCut,
  };
}

/** A block's drawn lines; `didCut`: a line lost text to the width. */
export interface BlockLines {
  readonly lines: string[];
  readonly didCut: boolean;
}
