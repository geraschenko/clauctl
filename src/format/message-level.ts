/** The level each element renders at in `format` output.
 *  TODO(presentation policy stage 3): replace with the policy's level(kind). */

import type { ElementKind, ShownLevel } from "../view/entry-view/index.ts";
import type { MessageFormatOptions } from "./types.ts";

/** Tools: from --tool-results; thinking: its one-line summary; the rest
 *  expanded. Coalesced runs are messages.ts' own (stage 4). */
export function messageLevel(
  kind: ElementKind,
  options: MessageFormatOptions,
): ShownLevel {
  switch (kind.kind) {
    case "tool":
      return options.toolResults;
    case "thinking":
      return "one-line";
    case "prompt":
    case "command":
    case "assistantText":
    case "compactSummary":
    case "attachment":
      return "expanded";
  }
}
