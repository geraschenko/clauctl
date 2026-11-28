/** tool_use id → the call (tool name and input), folded over a session's
 *  entries so tool_result entries can render through their call after
 *  filtering hides it. Each owner (session trees, entry sink, `format tree`)
 *  keeps its map incrementally as entries are ingested. */

import { isRecord } from "../generated/util.ts";
import type { SessionEntry } from "./file.ts";

export interface ToolCall {
  readonly name: string;
  readonly input: unknown;
}

export function trackToolCalls(
  entry: SessionEntry,
  toolCalls: Map<string, ToolCall>,
): void {
  const content = isRecord(entry.message) ? entry.message.content : undefined;
  if (!Array.isArray(content)) {
    return;
  }
  for (const block of content) {
    if (
      isRecord(block) &&
      block.type === "tool_use" &&
      typeof block.id === "string" &&
      typeof block.name === "string"
    ) {
      toolCalls.set(block.id, { name: block.name, input: block.input });
    }
  }
}
