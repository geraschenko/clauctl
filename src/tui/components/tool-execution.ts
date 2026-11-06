// Renders claude's transcript layout —
//
//   ▸ Name(arg)                call wrapped to ≤2 lines, "…)" truncated
//     ⤷  summary               the tool view's collapsed text
//
// or, for a call with a description (Bash), the description in the
// parentheses and the arg as one truncated line beneath it —
//
//   ▸ Bash(description)
//         command
//     ⤷  N lines (ctrl+o to expand)
//
// with colors/formats captured by scripts/tui-parity/ (claude-derived:
// update against fresh captures on claude version bumps), except the
// glyphs (claude draws `●` and `⎿ `+nbsp; ours come from glyphs.ts so the
// transcript and the session tree agree), the two-line Bash call and
// the collapse rule — decided divergences, see docs/specs/
// tree-presentation.md and docs/specs/tui-rendering-parity.md. The lines
// are the tool's element view (renderTool) behind the `▸` gutter, coloured
// by the result's state. Expanded also shows the nested subagent
// transcript, which stays hidden while collapsed behind the "(ctrl+o to
// expand)" hint line (the key from the keybindings). pi lineage: the
// Component/Container shapes.

import {
  type Component,
  Container,
  getCapabilities,
} from "@earendil-works/pi-tui";
import type { HookOutput } from "../../core/session/hook-output.ts";
import type { ToolCall } from "../../core/session/track-tool-calls.ts";
import { keyHint } from "../keybindings.ts";
import { CachedLinesComponent, Memo } from "./cached-lines.ts";
import {
  ANSI_STYLE,
  hintFits,
  MARKDOWN_THEME,
  TOOL_CALL_GLYPH,
} from "../../view/style/index.ts";
import {
  type CoalescedClause,
  elementView,
  type ExpansionLevel,
  type PresentationContext,
  type ShownLevel,
  toolViewFor,
  type ElementRendering,
} from "../../view/element-view/index.ts";
import type { ToolElement, ToolResult } from "../../view/element/index.ts";

/** Columns of the `▸ ` gutter. */
const GUTTER_WIDTH = 2;
const GUTTER_INDENT = " ".repeat(GUTTER_WIDTH);

export class ToolExecutionComponent extends CachedLinesComponent {
  private readonly subagentContainer = new Container();
  readonly call: ToolCall;
  private readonly toolCallId: string;
  private readonly cwd: string | undefined;
  private readonly hiddenWhilePending: boolean;
  private expansionLevel: ExpansionLevel = "collapsed";
  private result?: ToolResult;
  private readonly hookOutputs: HookOutput[] = [];
  /** Shared by coalescedClauses and computeLines, so an element renders
   *  once per width. */
  private readonly elementRenderingMemo = new Memo<
    ElementRendering | undefined
  >();

  constructor(toolCallId: string, call: ToolCall, cwd: string | undefined) {
    super();
    this.toolCallId = toolCallId;
    this.call = call;
    this.cwd = cwd;
    this.hiddenWhilePending =
      toolViewFor(call.name).hiddenWhilePending === true;
  }

  updateResult(result: ToolResult): void {
    this.result = result;
  }

  setExpansionLevel(level: ExpansionLevel): void {
    this.expansionLevel = level;
  }

  /** Show a hook's output naming this tool under its result. */
  addHookOutput(hookOutput: HookOutput): void {
    this.hookOutputs.push(hookOutput);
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
    this.elementRenderingMemo.clear();
    this.subagentContainer.invalidate();
  }

  protected cacheKey(): readonly unknown[] {
    return [
      this.expansionLevel,
      this.result,
      this.hookOutputs.length,
      keyHint("app.tools.expand", "to expand"),
    ];
  }

  private element(): ToolElement {
    return {
      kind: "tool",
      toolCallId: this.toolCallId,
      apiMessageFacts: undefined,
      call: this.call,
      cwd: this.cwd,
      ...(this.result !== undefined && { result: this.result }),
      hookOutputs: this.hookOutputs,
    };
  }

  /** The TUI's presentation at a component width: the view gets the
   *  columns after the gutter. */
  private presentationContext(width: number): PresentationContext {
    const expandHint = keyHint("app.tools.expand", "to expand");
    return {
      style: ANSI_STYLE,
      width: width - GUTTER_WIDTH,
      markdownTheme: MARKDOWN_THEME,
      hyperlinks: getCapabilities().hyperlinks,
      ...(expandHint !== undefined && { expandHint }),
    };
  }

  /** The level the call renders at; undefined when nothing renders:
   *  hidden, or pending under hiddenWhilePending. */
  private shownLevel(): ShownLevel | undefined {
    const level = this.expansionLevel;
    return level === "hidden" ||
      (this.result === undefined && this.hiddenWhilePending)
      ? undefined
      : level;
  }

  /** The call's clause in a coalesced run at `width`: `[]` when hidden;
   *  undefined when it stands alone (not coalesced; pending under
   *  hiddenWhilePending; or the view declines, as with allow feedback) and
   *  renders the lines of the same rendering. */
  coalescedClauses(width: number): readonly CoalescedClause[] | undefined {
    if (this.expansionLevel === "hidden") {
      return [];
    }
    const rendering = this.elementRendering(width);
    return rendering?.level === "coalesced"
      ? [rendering.coalescedClause]
      : undefined;
  }

  /** The element's rendering at a component width; undefined when nothing
   *  renders. */
  private elementRendering(width: number): ElementRendering | undefined {
    return this.elementRenderingMemo.get([width, ...this.cacheKey()], () =>
      this.computeElementRendering(width),
    );
  }

  private computeElementRendering(width: number): ElementRendering | undefined {
    const level = this.shownLevel();
    return level === undefined
      ? undefined
      : elementView.render(
          this.element(),
          level,
          this.presentationContext(width),
        );
  }

  protected computeLines(width: number): string[] {
    const rendering = this.elementRendering(width);
    // A clause draws in its run's line (coalescedClauses), not here.
    if (rendering === undefined || rendering.level === "coalesced") {
      return [];
    }
    const glyph =
      this.result === undefined
        ? ANSI_STYLE.grey(TOOL_CALL_GLYPH)
        : this.result.isError
          ? ANSI_STYLE.error(TOOL_CALL_GLYPH)
          : ANSI_STYLE.success(TOOL_CALL_GLYPH);
    return [
      "",
      ...rendering.lines.map((line, index) =>
        index === 0 ? `${glyph} ${line}` : `${GUTTER_INDENT}${line}`,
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
      return hint === undefined || !hintFits(hint, width - GUTTER_WIDTH)
        ? ownLines
        : [...ownLines, ANSI_STYLE.grey(`${GUTTER_INDENT}${hint}`)];
    }
    return [
      ...ownLines,
      ...this.subagentContainer
        .render(Math.max(1, width - GUTTER_WIDTH))
        .map((line) => `${GUTTER_INDENT}${line}`),
    ];
  }
}
