// `todo_reminder` / `task_reminder`: `{content: [...], itemCount: N}`.

import { isRecord } from "../../../core/generated/util.ts";
import type { AttachmentView } from "./attachment-view.ts";
import { attachmentClause, wireTextLines } from "./default-attachment-view.ts";
import { numberField } from "../../payload.ts";

interface TodoReminderPayload {
  content?: unknown;
  itemCount?: number;
}

export const todoReminderView: AttachmentView<TodoReminderPayload> = {
  clause: (_payload, type) => attachmentClause(type),
  render: (payload, wireTexts, level, context) =>
    wireTextLines(context.type, summary(payload), wireTexts, level, context),
};

function summary(payload: TodoReminderPayload): string {
  const content = isRecord(payload) ? payload.content : undefined;
  const count =
    numberField(payload, "itemCount") ??
    (Array.isArray(content) ? content.length : 0);
  return `${count} item${count === 1 ? "" : "s"}`;
}
