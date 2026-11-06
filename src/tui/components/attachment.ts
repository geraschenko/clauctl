// A standalone attachment or hook output at its transcript level, through
// its element view (grey lines). The visible layout is provisional: indented 2,
// after one blank line.

import {
  type CoalescedClause,
  elementView,
  type ExpansionLevel,
  type ElementRendering,
} from "../../view/element-view/index.ts";
import type {
  AttachmentElement,
  HookOutputElement,
} from "../../view/element/index.ts";
import { ANSI_STYLE, MARKDOWN_THEME } from "../../view/style/index.ts";
import { CachedLinesComponent, Memo } from "./cached-lines.ts";

export class AttachmentComponent extends CachedLinesComponent {
  readonly element: AttachmentElement | HookOutputElement;
  private expansionLevel: ExpansionLevel;
  /** Shared by coalescedClauses and computeLines, so the element renders
   *  once per width. */
  private readonly elementRenderingMemo = new Memo<
    ElementRendering | undefined
  >();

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

  /** The element's clause in a coalesced run at `width`: `[]` when
   *  hidden; undefined when it stands alone (its view gave no clause) and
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

  /** The element's rendering at a component width, behind the 2-column
   *  indent; undefined when hidden. */
  private elementRendering(width: number): ElementRendering | undefined {
    return this.elementRenderingMemo.get([width, ...this.cacheKey()], () =>
      this.computeElementRendering(width),
    );
  }

  private computeElementRendering(width: number): ElementRendering | undefined {
    const level = this.expansionLevel;
    return level === "hidden"
      ? undefined
      : elementView.render(this.element, level, {
          style: ANSI_STYLE,
          width: Math.max(1, width - 2),
          markdownTheme: MARKDOWN_THEME,
          hyperlinks: false,
        });
  }

  override invalidate(): void {
    super.invalidate();
    this.elementRenderingMemo.clear();
  }

  protected cacheKey(): readonly unknown[] {
    return [this.expansionLevel];
  }

  protected computeLines(width: number): string[] {
    const rendering = this.elementRendering(width);
    // A clause draws in its run's line (coalescedClauses), not here.
    if (rendering === undefined || rendering.level === "coalesced") {
      return [];
    }
    return ["", ...rendering.lines.map((line) => `  ${line}`)];
  }
}
