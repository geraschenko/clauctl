/** The entry view of tool results: one element per result, each absorbed
 *  into its call's `tool:<Name>` kind. */

import { isRecord } from "../../core/generated/util.ts";
import type { SessionEntry } from "../../core/session/file.ts";
import { elementView, UNKNOWN_TOOL_CALL } from "../element-view/index.ts";
import type { EntryContent } from "../element/index.ts";
import { TOOL_RESULT_ERROR_GLYPH, TOOL_RESULT_GLYPH } from "../style/index.ts";
import { jsonLength } from "../payload.ts";
import { elementsLines } from "./elements-lines.ts";
import type { EntryView } from "./entry-view.ts";
import { recordBlocks } from "./message-content.ts";
import { entryCwd, toolKind } from "./tool-element.ts";

export const toolResultsEntryView: EntryView<
  Extract<EntryContent, { kind: "toolResults" }>
> = {
  glyph: ({ anyFailed }) =>
    anyFailed ? TOOL_RESULT_ERROR_GLYPH : TOOL_RESULT_GLYPH,
  size: toolResultSize,
  shown(content, toolCalls, levelOf) {
    if (content.results.length === 0) {
      return levelOf({ kind: "tool", name: UNKNOWN_TOOL_CALL.name }) ===
        "hidden"
        ? undefined
        : content;
    }
    const results = content.results.filter(
      (result) => levelOf(toolKind(toolCalls, result.toolUseId)) !== "hidden",
    );
    if (results.length === 0) {
      return undefined;
    }
    // anyFailed also counts id-less blocks, which no result carries.
    return results.length === content.results.length
      ? content
      : { ...content, results, anyFailed: results.some((r) => r.isError) };
  },
  render: (entry, { results }, toolCalls, levelOf, presentationContext) => ({
    // A result renders apart from its call: its call's row carries the
    // call.
    lines: elementsLines(
      results.map((result) => ({
        kind: toolKind(toolCalls, result.toolUseId),
        render: (level) =>
          elementView.render(
            {
              kind: "toolResult",
              call: toolCalls.get(result.toolUseId) ?? UNKNOWN_TOOL_CALL,
              cwd: entryCwd(entry),
              result,
            },
            level,
            presentationContext,
          ),
      })),
      levelOf,
    ),
  }),
};

/** A result's content is a string or text blocks; anything else counts by
 *  its JSON. */
function toolResultSize(entry: SessionEntry): number {
  let size = 0;
  for (const block of recordBlocks(entry)) {
    if (block.type !== "tool_result") {
      continue;
    }
    const content = block.content;
    if (typeof content === "string") {
      size += content.length;
    } else if (Array.isArray(content)) {
      for (const part of content) {
        size +=
          isRecord(part) && typeof part.text === "string"
            ? part.text.length
            : jsonLength(part);
      }
    } else {
      size += jsonLength(content);
    }
  }
  return size;
}
