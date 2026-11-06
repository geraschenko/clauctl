/**
 * Element views of attachments (`entry.attachment` of an `attachment`
 * entry, rendered with its wire texts): each view summarizes its payload
 * after `<type>: ` and renders through wireTextRendering (see
 * docs/specs/entry-views.md). Size is not
 * the payload's to give: the entry view sizes the attachment by its wire
 * rendering. Payload shapes are the CLI's and untrusted; every view reads
 * its fields defensively and falls back rather than throwing. Unknown
 * types take `defaultAttachmentView`.
 */

import { oneLinePrefix } from "../../../core/generated/text.ts";
import { stringField } from "../../payload.ts";
import type { ShownLevel } from "../expansion-level.ts";
import type {
  PresentationContext,
  ElementRendering,
} from "../element-rendering.ts";
import { wireTextRendering } from "./wire-text-rendering.ts";

export interface AttachmentViewContext extends PresentationContext {
  /** The attachment's type: the header's `<type>: ` prefix. */
  readonly type: string;
}

/** Header: `<type>: <summary>`, the summary scanned to at most the width
 *  + 1 chars (see oneLinePrefix). Body from the wire texts (wireTextRendering). */
export interface AttachmentView<P> {
  render(
    payload: P,
    wireTexts: readonly string[] | undefined,
    level: ShownLevel,
    context: AttachmentViewContext,
  ): ElementRendering;
}

/** Summary: the first string among `text`, `content`, else the payload
 *  JSON. */
export const defaultAttachmentView: AttachmentView<unknown> = {
  render: (payload, wireTexts, level, context) =>
    wireTextRendering(
      context.type,
      oneLinePrefix(
        stringField(payload, "text") ??
          stringField(payload, "content") ??
          JSON.stringify(payload) ??
          "",
        context.width,
      ),
      wireTexts,
      level,
      context,
    ),
};
