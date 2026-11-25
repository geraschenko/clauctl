// `token_usage`: `{used, total, remaining}` — the wire text without its
// `<system-reminder>` wrapper.

import { numberField } from "../../../core/generated/util.ts";
import type { AttachmentView } from "./attachment-view.ts";
import { attachmentClause, wireTextLines } from "./default-attachment-view.ts";

interface TokenUsagePayload {
  used?: number;
  total?: number;
  remaining?: number;
}

export const tokenUsageView: AttachmentView<TokenUsagePayload> = {
  clause: (_payload, type) => attachmentClause(type),
  render: (payload, wireTexts, level, context) =>
    wireTextLines(context.type, summary(payload), wireTexts, level, context),
};

function summary(payload: TokenUsagePayload): string {
  const used = numberField(payload, "used");
  const total = numberField(payload, "total");
  const remaining = numberField(payload, "remaining");
  return used === undefined || total === undefined || remaining === undefined
    ? ""
    : `${used}/${total}; ${remaining} remaining`;
}
