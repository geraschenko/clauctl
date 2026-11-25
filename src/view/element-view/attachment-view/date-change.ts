// `date_change`: `{newDate}`.

import { stringField } from "../../../core/generated/util.ts";
import type { AttachmentView } from "./attachment-view.ts";
import { attachmentClause, wireTextLines } from "./default-attachment-view.ts";
import { oneLinePrefix } from "../../../core/generated/text.ts";

interface DateChangePayload {
  newDate?: string;
}

export const dateChangeView: AttachmentView<DateChangePayload> = {
  clause: (_payload, type) => attachmentClause(type),
  render: (payload, wireTexts, level, context) =>
    wireTextLines(
      context.type,
      summary(payload, context.width),
      wireTexts,
      level,
      context,
    ),
};

function summary(payload: DateChangePayload, width: number): string {
  return oneLinePrefix(stringField(payload, "newDate") ?? "", width);
}
