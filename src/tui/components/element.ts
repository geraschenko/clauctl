// One element as its own transcript item (an attachment, a hook output or
// result without its call, a banner-like marker, a compact summary, an
// `other` entry) at its transcript level, through its element view.

import {
  type CoalescedClause,
  type ElementKind,
  elementLevel,
  elementView,
  type ExpansionLevel,
  type LinesShownElement,
  type ShownElement,
  shownElement,
  shownOutsideRun,
} from "../../view/element-view/index.ts";
import type { Element } from "../../view/element/index.ts";
import { ANSI_STYLE, MARKDOWN_THEME } from "../../view/style/index.ts";
import { keyHint } from "../keybindings.ts";
import { CachedLinesComponent, Memo } from "./cached-lines.ts";
import { spacedBlock } from "./spacing.ts";

/** Every standalone element sits two columns in. */
const ELEMENT_INDENT = 2;

export class ElementComponent extends CachedLinesComponent {
  readonly element: Element;
  private levelOf: (elementKind: ElementKind) => ExpansionLevel;
  private readonly linesOutsideRun = new Memo<string[]>();

  constructor(
    element: Element,
    levelOf: (elementKind: ElementKind) => ExpansionLevel,
  ) {
    super();
    this.element = element;
    this.levelOf = levelOf;
  }

  setLevelOf(levelOf: (elementKind: ElementKind) => ExpansionLevel): void {
    this.levelOf = levelOf;
  }

  /** The element's clause in a coalesced run: `[]` when hidden; undefined
   *  when it stands alone. */
  coalescedClauses(): readonly CoalescedClause[] | undefined {
    if (elementLevel(this.element, this.levelOf) === "hidden") {
      return [];
    }
    const shown = this.shown();
    return shown?.level === "coalesced" ? [shown.clause] : undefined;
  }

  private shown(): ShownElement | undefined {
    return shownElement(this.element, this.levelOf);
  }

  /** The element is fixed at construction, so only what renders it
   *  enters the key. */
  protected cacheKey(): readonly unknown[] {
    return [this.levelOf, keyHint("app.tools.expand", "to expand")];
  }

  /** Its lines: a one-line element stacks, a collapsed or expanded one
   *  is a spaced block. A clause draws in its run's line
   *  (coalescedClauses), not here. */
  protected computeLines(width: number): string[] {
    const shown = this.shown();
    return shown === undefined || shown.level === "coalesced"
      ? []
      : this.shownLines(shown, width);
  }

  /** Its lines when its clause is its run's only one
   *  (`shownOutsideRun`). */
  renderOutsideRun(width: number): string[] {
    return this.linesOutsideRun.get([width, ...this.cacheKey()], () => {
      const shown = this.shown();
      return shown === undefined
        ? []
        : this.shownLines(shownOutsideRun(shown, this.levelOf), width);
    });
  }

  override invalidate(): void {
    super.invalidate();
    this.linesOutsideRun.clear();
  }

  private shownLines(shown: LinesShownElement, width: number): string[] {
    switch (shown.level) {
      case "one-line":
        return this.elementLines(shown, width);
      case "collapsed":
      case "expanded":
        return spacedBlock(this.elementLines(shown, width));
    }
  }

  private elementLines(shown: LinesShownElement, width: number): string[] {
    const expandHint = keyHint("app.tools.expand", "to expand");
    const indent = " ".repeat(ELEMENT_INDENT);
    return elementView
      .render(shown, {
        style: ANSI_STYLE,
        width: Math.max(1, width - ELEMENT_INDENT),
        markdownTheme: MARKDOWN_THEME,
        hyperlinks: false,
        ...(expandHint !== undefined && { expandHint }),
      })
      .map((line) => `${indent}${line}`);
  }
}
