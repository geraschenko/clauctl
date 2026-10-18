// An attachment entry at its transcript level, through its attachment view.
// Attachments render hidden until the policy's per-type audit
// (TODO(presentation policy stage 3)); the visible layout is provisional:
// grey, indented 2, after one blank line.

import type { CoalescedClause } from "../../view/element-view/index.ts";
import {
  attachmentViewFor,
  type ExpansionLevel,
} from "../../view/element-view/index.ts";
import type { EntryContent } from "../../view/entry-content.ts";
import { ANSI_STYLE } from "../../view/style.ts";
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

  /** None at hidden; attachment views offer no clause, so a shown
   *  attachment breaks a run. */
  coalescedClauses(): readonly CoalescedClause[] | undefined {
    return this.expansionLevel === "hidden" ? [] : undefined;
  }

  protected cacheKey(): readonly unknown[] {
    return [this.expansionLevel];
  }

  protected computeLines(width: number): string[] {
    if (this.expansionLevel === "hidden") {
      return [];
    }
    const { type, payload, wireTexts } = this.content;
    const rendering = attachmentViewFor(type).render(
      payload,
      wireTexts,
      this.expansionLevel,
      { maxChars: Math.max(1, width - 2), type },
    );
    const texts = [
      rendering.header,
      ...rendering.body.map((block) => block.text),
    ];
    return [
      "",
      ...texts
        .flatMap((text) => text.split("\n"))
        .map((line) => `  ${ANSI_STYLE.grey(line)}`),
    ];
  }
}
