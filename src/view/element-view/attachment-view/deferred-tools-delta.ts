// `deferred_tools_delta`: `{addedNames[], removedNames[], …}`.

import type { AttachmentView } from "./attachment-view.ts";
import { wireTextRendering } from "./wire-text-rendering.ts";
import { stringList } from "../../payload.ts";

interface DeferredToolsDeltaPayload {
  addedNames?: unknown;
  removedNames?: unknown;
}

export const deferredToolsDeltaView: AttachmentView<DeferredToolsDeltaPayload> =
  {
    render: (payload, wireTexts, level, context) =>
      wireTextRendering(
        context.type,
        summary(payload),
        wireTexts,
        level,
        context,
      ),
  };

function summary(payload: DeferredToolsDeltaPayload): string {
  return `+${stringList(payload, "addedNames").length} -${stringList(payload, "removedNames").length}`;
}
