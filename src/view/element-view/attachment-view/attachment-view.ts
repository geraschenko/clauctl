/**
 * Element views of attachments (`entry.attachment` of an `attachment`
 * entry, rendered with its wire texts): each view summarizes its payload
 * after `<type>: ` and renders through wireTextLines (see
 * docs/specs/entry-views.md). Size is not
 * the payload's to give: `entryMarks` sizes the attachment by its wire
 * rendering. Payload shapes are the CLI's and untrusted; every view reads
 * its fields defensively and falls back rather than throwing. Unknown
 * types take `defaultAttachmentView` (default-attachment-view.ts).
 */

import type { LinesLevel } from "../expansion-level.ts";
import type { CoalescedClause } from "../coalesced-clause.ts";
import type { PresentationContext } from "../presentation-context.ts";

export interface AttachmentViewContext extends PresentationContext {
  /** The attachment's type: the header's `<type>: ` prefix. */
  readonly type: string;
}

/** Header: `<type>: <summary>`, the summary scanned to at most the width
 *  + 1 chars (see oneLinePrefix). Body from the wire texts (wireTextLines). */
export interface AttachmentView<P> {
  /** The attachment's clause in a coalesced run. */
  clause(payload: P, type: string): CoalescedClause;
  render(
    payload: P,
    wireTexts: readonly string[] | undefined,
    level: LinesLevel,
    context: AttachmentViewContext,
  ): readonly string[];
}
