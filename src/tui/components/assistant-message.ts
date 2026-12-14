// Custom, pi lineage (coding-agent's assistant-message.ts): renders an
// assistant message's thinking and text elements through `elementView`,
// each at `elementLevel`. Rendering improvements arrive through the
// element views; this component keeps only layout:
// - claude-style layout (parity spec): text carries a `●` gutter overlaid
//   on its first line, thinking a `✻`, and outputPad defaults to 2 so
//   continuation lines sit at claude's 2-space indent;
// - an element at collapsed or above is a spaced block (spacing.ts); the
//   OSC 133 zone wraps the joined blocks inside their outer blank lines;
// - a message whose shown elements are all coalesced gives their clauses
//   to its run (coalescedClauses) and draws nothing itself;
// - tool elements render as their own components (transcript.ts) and only
//   withhold the OSC 133 prompt zone.

import type { MarkdownTheme } from "@earendil-works/pi-tui";
import { withPromptZone } from "./prompt-zone.ts";
import { joinBlocks, spacedBlock } from "./spacing.ts";
import { CachedLinesComponent, Memo } from "./cached-lines.ts";
import type { AssistantElement, Element } from "../../view/element/index.ts";
import {
  ANSI_STYLE,
  ASSISTANT_GLYPH,
  MARKDOWN_THEME,
  THINKING_GLYPH,
} from "../../view/style/index.ts";
import {
  type CoalescedClause,
  type ElementKind,
  elementView,
  type ExpansionLevel,
  type LinesShownElement,
  type ShownElement,
  shownElements,
  shownOutsideRun,
  markContinuedThinkingShown,
  type ShownElementGroup,
} from "../../view/element-view/index.ts";

export class AssistantMessageComponent extends CachedLinesComponent {
  private elements: readonly AssistantElement[];
  private levelOf: (elementKind: ElementKind) => ExpansionLevel;
  private readonly markdownTheme: MarkdownTheme;
  private outputPad: number;
  /** The last thought block's message id before its first element
   *  (`markContinuedThinking`). */
  private lastThoughtMessageIdBefore: string | undefined;
  /** Shared by coalescedClauses, computeLines and markContinuedThinking. */
  private readonly shownElementGroupMemo = new Memo<ShownElementGroup>();
  private readonly linesOutsideRun = new Memo<string[]>();

  /** The message's elements as `assistantElements` built them; tool
   *  elements render as their own components and only withhold the
   *  OSC 133 zone (a message with tool calls gets none). */
  constructor(
    elements: readonly AssistantElement[],
    levelOf: (elementKind: ElementKind) => ExpansionLevel,
    markdownTheme: MarkdownTheme = MARKDOWN_THEME,
    outputPad = 2,
  ) {
    super();
    this.elements = elements;
    this.levelOf = levelOf;
    this.markdownTheme = markdownTheme;
    this.outputPad = outputPad;
  }

  override invalidate(): void {
    super.invalidate();
    this.linesOutsideRun.clear();
    this.shownElementGroupMemo.clear();
  }

  updateContent(elements: readonly AssistantElement[]): void {
    this.elements = elements;
  }

  setLevelOf(levelOf: (elementKind: ElementKind) => ExpansionLevel): void {
    this.levelOf = levelOf;
  }

  setOutputPad(padding: number): void {
    this.outputPad = padding;
  }

  /** Marks its shown thinking blocks continued after the shown elements
   *  before it, the last thought block among them being
   *  `lastThoughtMessageId`'s (`markContinuedThinking`); returns the id
   *  after its own. */
  markContinuedThinking(
    lastThoughtMessageId: string | undefined,
  ): string | undefined {
    this.lastThoughtMessageIdBefore = lastThoughtMessageId;
    return this.shownElementGroup().lastThoughtMessageId;
  }

  /** Its shown thinking and text elements' clauses when every one is
   *  coalesced; undefined when any shows lines (it stands alone). */
  coalescedClauses(): readonly CoalescedClause[] | undefined {
    const clauses: CoalescedClause[] = [];
    for (const shownElement of this.shownElements()) {
      if (shownElement.level !== "coalesced") {
        return undefined;
      }
      clauses.push(shownElement.clause);
    }
    return clauses;
  }

  protected cacheKey(): readonly unknown[] {
    return [
      this.elements,
      this.levelOf,
      this.lastThoughtMessageIdBefore,
      this.outputPad,
    ];
  }

  protected computeLines(width: number): string[] {
    return this.shownLines(
      this.shownElements().flatMap((shownElement) =>
        shownElement.level === "coalesced" ? [] : [shownElement],
      ),
      width,
    );
  }

  /** Its lines when its clause is its run's only one
   *  (`shownOutsideRun`). */
  renderOutsideRun(width: number): string[] {
    return this.linesOutsideRun.get([width, ...this.cacheKey()], () =>
      this.shownLines(
        this.shownElements().map((shownElement) =>
          shownOutsideRun(shownElement, this.levelOf),
        ),
        width,
      ),
    );
  }

  private shownLines(
    shownElements: readonly LinesShownElement[],
    width: number,
  ): string[] {
    const blocks = shownElements.map(
      (shownElement): { lines: string[]; isSpaced: boolean } => {
        switch (shownElement.level) {
          case "one-line":
            return {
              lines: this.elementLines(shownElement, width),
              isSpaced: false,
            };
          case "collapsed":
          case "expanded":
            return {
              lines: spacedBlock(this.elementLines(shownElement, width)),
              isSpaced: true,
            };
        }
      },
    );
    // An empty block has no outer blank lines for the zone to sit inside.
    const shownBlocks = blocks.filter((block) => block.lines.length > 0);
    const lines = joinBlocks(shownBlocks.map((block) => block.lines));
    if (this.elements.some((element) => element.kind === "tool")) {
      return lines;
    }
    // The zone goes inside the outer blank lines: zone marks on a blank
    // line would make it non-blank, and the junction with a neighbour
    // would keep both blank lines.
    const top = shownBlocks[0]?.isSpaced === true ? 1 : 0;
    const bottom = shownBlocks.at(-1)?.isSpaced === true ? 1 : 0;
    return [
      ...lines.slice(0, top),
      ...withPromptZone(lines.slice(top, lines.length - bottom)),
      ...lines.slice(lines.length - bottom),
    ];
  }

  /** Its thinking and text elements at `elementLevel`, hidden ones
   *  dropped, later blocks of a message's thinking marked continued. */
  private shownElements(): readonly ShownElement[] {
    return this.shownElementGroup().shownElements;
  }

  private shownElementGroup(): ShownElementGroup {
    return this.shownElementGroupMemo.get(
      [this.elements, this.levelOf, this.lastThoughtMessageIdBefore],
      () =>
        markContinuedThinkingShown(
          shownElements(
            this.elements.filter((element) => element.kind !== "tool"),
            this.levelOf,
          ),
          this.lastThoughtMessageIdBefore,
        ),
    );
  }

  /** An element's lines behind the output pad. A glyph overlays the
   *  pad's first two columns on the first line: `●` on assistant text,
   *  `✻` on thinking. */
  private elementLines(
    shownElement: LinesShownElement,
    width: number,
  ): string[] {
    const pad = this.outputPad;
    const lines = elementView.render(shownElement, {
      style: ANSI_STYLE,
      width: width - pad,
      markdownTheme: this.markdownTheme,
      hyperlinks: false,
    });
    const glyph = pad >= 2 ? gutterGlyph(shownElement.element) : undefined;
    return lines.map((line, index) =>
      index === 0 && glyph !== undefined
        ? `${glyph} ${" ".repeat(pad - 2)}${line}`
        : line === ""
          ? ""
          : `${" ".repeat(pad)}${line}`,
    );
  }
}

/** The styled glyph on the first line of an assistant message's element;
 *  undefined where it has none. */
function gutterGlyph(element: Element): string | undefined {
  switch (element.kind) {
    case "assistantText":
      return ANSI_STYLE.white(ASSISTANT_GLYPH);
    case "thinking":
      return ANSI_STYLE.grey(THINKING_GLYPH);
    case "attachment":
    case "compactBoundary":
    case "compactSummary":
    case "control":
    case "hookOutput":
    case "interruptMarker":
    case "notice":
    case "other":
    case "tool":
    case "toolResult":
    case "userTurnPart":
      return undefined;
  }
}
