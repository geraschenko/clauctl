// A standalone attachment or hook output at its transcript level, through
// its element view (grey lines). The visible layout is provisional: indented 2.

import {
  type CoalescedClause,
  elementView,
  type ExpansionLevel,
  type LinesLevel,
  type ShownElement,
  showAtLevel,
} from "../../view/element-view/index.ts";
import type {
  AttachmentElement,
  HookOutputElement,
} from "../../view/element/index.ts";
import { ANSI_STYLE, MARKDOWN_THEME } from "../../view/style/index.ts";
import { CachedLinesComponent } from "./cached-lines.ts";
import { spacedBlock } from "./spacing.ts";

export class AttachmentComponent extends CachedLinesComponent {
  readonly element: AttachmentElement | HookOutputElement;
  private expansionLevel: ExpansionLevel;

  constructor(
    element: AttachmentElement | HookOutputElement,
    level: ExpansionLevel,
  ) {
    super();
    this.element = element;
    this.expansionLevel = level;
  }

  setExpansionLevel(level: ExpansionLevel): void {
    this.expansionLevel = level;
  }

  /** The element's clause in a coalesced run: `[]` when hidden; undefined
   *  when it stands alone. */
  coalescedClauses(): readonly CoalescedClause[] | undefined {
    if (this.expansionLevel === "hidden") {
      return [];
    }
    const shownAttachment = this.shownAttachment();
    return shownAttachment?.level === "coalesced"
      ? [shownAttachment.clause]
      : undefined;
  }

  /** The element at its transcript level; undefined when hidden. */
  private shownAttachment(): ShownElement | undefined {
    return this.expansionLevel === "hidden"
      ? undefined
      : showAtLevel(this.element, this.expansionLevel);
  }

  protected cacheKey(): readonly unknown[] {
    return [this.expansionLevel];
  }

  /** Its lines; a spaced block at collapsed and above. A clause draws
   *  in its run's line (coalescedClauses), not here. */
  protected computeLines(width: number): string[] {
    const shownAttachment = this.shownAttachment();
    if (shownAttachment === undefined) {
      return [];
    }
    switch (shownAttachment.level) {
      case "coalesced":
        return [];
      case "one-line":
        return this.elementLines(shownAttachment.level, width);
      case "collapsed":
      case "expanded":
        return spacedBlock(this.elementLines(shownAttachment.level, width));
    }
  }

  private elementLines(level: LinesLevel, width: number): string[] {
    return elementView
      .render(this.element, level, {
        style: ANSI_STYLE,
        width: Math.max(1, width - 2),
        markdownTheme: MARKDOWN_THEME,
        hyperlinks: false,
      })
      .map((line) => `  ${line}`);
  }
}
