// `deferred_tools_delta`: `{addedNames[], removedNames[], …}`.

import type { AttachmentView } from "./attachment-view.ts";
import { attachmentClause, wireTextLines } from "./default-attachment-view.ts";
import { stringList } from "../../payload.ts";

interface DeferredToolsDeltaPayload {
  addedNames?: unknown;
  removedNames?: unknown;
}

export const deferredToolsDeltaView: AttachmentView<DeferredToolsDeltaPayload> =
  {
    clause: (_payload, type) => attachmentClause(type),
    render: (payload, wireTexts, level, context) =>
      wireTextLines(context.type, summary(payload), wireTexts, level, context),
  };

function summary(payload: DeferredToolsDeltaPayload): string {
  return `+${stringList(payload, "addedNames").length} -${stringList(payload, "removedNames").length}`;
}
