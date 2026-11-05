// A standalone attachment or hook output at its transcript level, through
// its element view. The visible layout is provisional: grey, indented 2,
// after one blank line.

import {
  type CoalescedClause,
  elementView,
  type ExpansionLevel,
  renderingBody,
  type ShownLevel,
  type TextRendering,
} from "../../view/element-view/index.ts";
import type {
  AttachmentElement,
  HookOutputElement,
} from "../../view/element/index.ts";
import { ANSI_STYLE } from "../../view/style/index.ts";
import { CachedLinesComponent } from "./cached-lines.ts";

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

  /** The element's clause in a coalesced run: `[]` when hidden;
   *  undefined when it stands alone (its view gave no clause). */
  coalescedClauses(): readonly CoalescedClause[] | undefined {
    const level = this.expansionLevel;
    if (level === "hidden") {
      return [];
    }
    const rendering = this.viewRendering(level, Number.POSITIVE_INFINITY);
    return rendering.level === "coalesced"
      ? [rendering.coalescedClause]
      : undefined;
  }

  private viewRendering(level: ShownLevel, maxChars: number): TextRendering {
    return elementView.render(this.element, level, {
      style: ANSI_STYLE,
      maxChars,
    });
  }

  protected cacheKey(): readonly unknown[] {
    return [this.expansionLevel];
  }

  protected computeLines(width: number): string[] {
    const level = this.expansionLevel;
    if (level === "hidden") {
      return [];
    }
    const rendering = this.viewRendering(level, Math.max(1, width - 2));
    // A clause draws in its run's line (coalescedClauses), not here.
    if (rendering.level === "coalesced") {
      return [];
    }
    const texts = [
      ...(rendering.header === undefined ? [] : [rendering.header]),
      ...renderingBody(rendering).map((block) => block.text),
    ];
    return [
      "",
      ...texts
        .flatMap((text) => text.split("\n"))
        .map((line) => `  ${ANSI_STYLE.grey(line)}`),
    ];
  }
}
