/** What a tool element needs from its entry and the session's calls. */

import type { SessionEntry } from "../../core/session/file.ts";
import type { ToolCall } from "../../core/session/track-tool-calls.ts";
import { type ElementKind, UNKNOWN_TOOL_CALL } from "../element-view/index.ts";

/** The element kind of the call `toolCallId` (absorbed results and hook
 *  contexts take it). */
export function toolKind(
  toolCalls: ReadonlyMap<string, ToolCall>,
  toolCallId: string,
): ElementKind {
  return {
    kind: "tool",
    name: (toolCalls.get(toolCallId) ?? UNKNOWN_TOOL_CALL).name,
  };
}

export function entryCwd(entry: SessionEntry): string | undefined {
  return typeof entry.cwd === "string" ? entry.cwd : undefined;
}
