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
// are the tool's element view (elementView.render) behind the `▸` gutter,
// coloured by the result's state. Expanded also shows the nested subagent
// transcript; below expanded the call's own expand hint says it is there.
// pi lineage: the Component/Container shapes.

import { type Component, getCapabilities } from "@earendil-works/pi-tui";
import type { HookOutput } from "../../core/session/hook-output.ts";
import type { ToolCall } from "../../core/session/track-tool-calls.ts";
import { keyHint } from "../keybindings.ts";
import { CachedLinesComponent, Memo } from "./cached-lines.ts";
import { joinBlocks, spacedBlock } from "./spacing.ts";
import {
  ANSI_STYLE,
  MARKDOWN_THEME,
  TOOL_CALL_GLYPH,
} from "../../view/style/index.ts";
import {
  type CoalescedClause,
  type ElementKind,
  elementLevel,
  elementView,
  type ExpansionLevel,
  type PresentationContext,
  type LinesShownElement,
  type ShownElement,
  shownElement,
  shownOutsideRun,
  toolViewFor,
} from "../../view/element-view/index.ts";
import type {
  ApiMessageFacts,
  ToolElement,
  ToolResult,
} from "../../view/element/index.ts";

/** Columns of the `▸ ` gutter. */
const GUTTER_WIDTH = 2;
const GUTTER_INDENT = " ".repeat(GUTTER_WIDTH);

export class ToolExecutionComponent extends CachedLinesComponent {
  /** Set when the first item nested under this call arrives (its
   *  `parent_tool_use_id`), so only a call that launches a subagent has
   *  one. Optional rather than a variant of the component: the variant
   *  would need, at construction, a list of the tool names that launch
   *  subagents, and would still lack a transcript until that first item. */
  private subagentTranscript: Component | undefined;
  private readonly linesOutsideRun = new Memo<string[]>();
  private toolElement: ToolElement;
  private levelOf: (elementKind: ElementKind) => ExpansionLevel;
  private readonly hiddenWhilePending: boolean;

  constructor(
    toolElement: ToolElement,
    levelOf: (elementKind: ElementKind) => ExpansionLevel,
  ) {
    super();
    this.toolElement = toolElement;
    this.levelOf = levelOf;
    this.hiddenWhilePending =
      toolViewFor(toolElement.call.name).hiddenWhilePending === true;
  }

  get call(): ToolCall {
    return this.toolElement.call;
  }

  get toolCallId(): string {
    return this.toolElement.toolCallId;
  }

  /** Replace the element's result. */
  updateResult(result: ToolResult): void {
    this.toolElement = { ...this.toolElement, result };
  }

  /** Append to the element's hook outputs: shown under its result. */
  addHookOutput(hookOutput: HookOutput): void {
    // A new element, not a push: the cache keys on its identity.
    this.toolElement = {
      ...this.toolElement,
      hookOutputs: [...this.toolElement.hookOutputs, hookOutput],
    };
  }

  /** The facts its message's entry carries (the stop reason), which the
   *  query frame it was built from lacked. */
  updateApiMessageFacts(apiMessageFacts: ApiMessageFacts): void {
    this.toolElement = { ...this.toolElement, apiMessageFacts };
  }

  setLevelOf(levelOf: (elementKind: ElementKind) => ExpansionLevel): void {
    this.levelOf = levelOf;
  }

  private expansionLevel(): ExpansionLevel {
    return elementLevel(this.toolElement, this.levelOf);
  }

  /** Its subagent's transcript: drawn below its lines at expanded; below
   *  expanded the call's last line carries the expand hint. */
  setSubagentTranscript(subagentTranscript: Component): void {
    this.subagentTranscript = subagentTranscript;
  }

  override invalidate(): void {
    super.invalidate();
    this.linesOutsideRun.clear();
    this.subagentTranscript?.invalidate();
  }

  protected cacheKey(): readonly unknown[] {
    return [
      this.levelOf,
      this.toolElement,
      this.subagentTranscript,
      keyHint("app.tools.expand", "to expand"),
    ];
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
      ...(this.subagentTranscript !== undefined && {
        sinkShowsMoreBelow: true,
      }),
    };
  }

  /** The call at the level it shows at; undefined when nothing renders:
   *  hidden, or pending under hiddenWhilePending. */
  private shownToolElement(): ShownElement | undefined {
    return this.toolElement.result === undefined && this.hiddenWhilePending
      ? undefined
      : shownElement(this.toolElement, this.levelOf);
  }

  /** The call's clause in a coalesced run: `[]` when hidden; undefined
   *  when it stands alone (not coalesced, or pending under
   *  hiddenWhilePending). */
  coalescedClauses(): readonly CoalescedClause[] | undefined {
    if (this.expansionLevel() === "hidden") {
      return [];
    }
    const shownToolElement = this.shownToolElement();
    return shownToolElement?.level === "coalesced"
      ? [shownToolElement.clause]
      : undefined;
  }

  protected computeLines(width: number): string[] {
    const shownToolElement = this.shownToolElement();
    // A clause draws in its run's line (coalescedClauses), not here.
    return shownToolElement === undefined ||
      shownToolElement.level === "coalesced"
      ? []
      : this.shownLines(shownToolElement, width);
  }

  /** Its lines when its clause is its run's only one
   *  (`shownOutsideRun`). */
  renderOutsideRun(width: number): string[] {
    return this.linesOutsideRun.get([width, ...this.cacheKey()], () => {
      const shownToolElement = this.shownToolElement();
      return shownToolElement === undefined
        ? []
        : this.shownLines(
            shownOutsideRun(shownToolElement, this.levelOf),
            width,
          );
    });
  }

  private shownLines(
    shownToolElement: LinesShownElement,
    width: number,
  ): string[] {
    const lines = elementView.render(
      shownToolElement,
      this.presentationContext(width),
    );
    const result = this.toolElement.result;
    const glyph =
      result === undefined
        ? ANSI_STYLE.grey(TOOL_CALL_GLYPH)
        : result.isError
          ? ANSI_STYLE.error(TOOL_CALL_GLYPH)
          : ANSI_STYLE.success(TOOL_CALL_GLYPH);
    const glyphLines = lines.map((line, index) =>
      index === 0 ? `${glyph} ${line}` : `${GUTTER_INDENT}${line}`,
    );
    switch (shownToolElement.level) {
      case "one-line":
        return glyphLines;
      case "collapsed":
      case "expanded":
        return spacedBlock(glyphLines);
    }
  }

  /** The subagent's transcript is drawn live, outside the cache: it
   *  changes as the subagent streams without notifying this component.
   *  It joins below the call's block like a part (spacing.ts). */
  override render(width: number): string[] {
    const ownLines = super.render(width);
    if (
      this.subagentTranscript === undefined ||
      this.shownToolElement()?.level !== "expanded"
    ) {
      return ownLines;
    }
    const nestedLines = this.subagentTranscript
      .render(Math.max(1, width - GUTTER_WIDTH))
      .map((line) => (line === "" ? "" : `${GUTTER_INDENT}${line}`));
    return joinBlocks([ownLines, nestedLines]);
  }
}
