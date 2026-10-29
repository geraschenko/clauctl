import type { MessageParam } from "@anthropic-ai/sdk/resources";
import { isRecord } from "../../core/generated/util.ts";
import type { ToolResult } from "./element.ts";

/** A `tool_result` block's wire `content` as the type declares it: a
 *  string, or the blocks that carry a string `type` (readers identify a
 *  block by it); anything else is "". */
export function toolResultContent(content: unknown): ToolResult["content"] {
  if (typeof content === "string") {
    return content;
  }
  return Array.isArray(content)
    ? content.filter(
        (block): block is Exclude<ToolResult["content"], string>[number] =>
          isRecord(block) && typeof block.type === "string",
      )
    : "";
}

/** The tool results in a user message's content (empty for plain user
 *  turns), with the message-level structured result (`tool_use_result`; a
 *  session entry's `toolUseResult`), the wire's per-tool payload. */
export function toolResultsOfContent(
  content: MessageParam["content"],
  toolUseResult: unknown,
): ToolResult[] {
  if (!Array.isArray(content)) {
    return [];
  }
  const resultBlocks = content.filter(
    (block) => isRecord(block) && block.type === "tool_result",
  );
  // The message-level tool_use_result is attributable to a specific result
  // only when the message carries exactly one tool_result block.
  const attributedToolUseResult =
    resultBlocks.length === 1 ? toolUseResult : undefined;
  return resultBlocks.flatMap((block) =>
    block.type === "tool_result" && typeof block.tool_use_id === "string"
      ? [
          {
            toolUseId: block.tool_use_id,
            content: toolResultContent(block.content),
            isError: block.is_error === true,
            toolUseResult: attributedToolUseResult,
          },
        ]
      : [],
  );
}
