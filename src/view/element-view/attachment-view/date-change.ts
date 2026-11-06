// `date_change`: `{newDate}`.

import type { AttachmentView } from "./attachment-view.ts";
import { wireTextRendering } from "./wire-text-rendering.ts";
import { stringField } from "../../payload.ts";
import { oneLinePrefix } from "../../../core/generated/text.ts";

interface DateChangePayload {
  newDate?: string;
}

export const dateChangeView: AttachmentView<DateChangePayload> = {
  render: (payload, wireTexts, level, context) =>
    wireTextRendering(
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
