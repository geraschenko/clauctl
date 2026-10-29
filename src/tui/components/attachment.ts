// An attachment entry at its transcript level, through its attachment view.
// Attachments render hidden until the policy's per-type audit
// (TODO(presentation policy stage 3)); the visible layout is provisional:
// grey, indented 2, after one blank line.

import type { CoalescedClause } from "../../view/element-view/index.ts";
import {
  attachmentViewFor,
  renderingBody,
  type ExpansionLevel,
  type ShownLevel,
  type ViewRendering,
} from "../../view/element-view/index.ts";
import type { EntryContent } from "../../view/element/index.ts";
import { ANSI_STYLE } from "../../view/style/index.ts";
import { CachedLinesComponent } from "./cached-lines.ts";

type AttachmentContent = Extract<EntryContent, { kind: "attachment" }>;

export class AttachmentComponent extends CachedLinesComponent {
  private readonly content: AttachmentContent;
  private expansionLevel: ExpansionLevel;

  constructor(content: AttachmentContent, level: ExpansionLevel) {
    super();
    this.content = content;
    this.expansionLevel = level;
  }

  get attachmentType(): string {
    return this.content.type;
  }

  setExpansionLevel(level: ExpansionLevel): void {
    this.expansionLevel = level;
  }

  /** The attachment's clause in a coalesced run: `[]` when hidden;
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

  private viewRendering(
    level: ShownLevel,
    maxChars: number,
  ): ViewRendering<string> {
    const { type, payload, wireTexts } = this.content;
    return attachmentViewFor(type).render(payload, wireTexts, level, {
      maxChars,
      type,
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
      rendering.header,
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
