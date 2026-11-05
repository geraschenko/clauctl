/** The entry view of tool results: one element per result, each absorbed
 *  into its call's `tool:<Name>` kind. */

import { isRecord } from "../../core/generated/util.ts";
import type { SessionEntry } from "../../core/session/file.ts";
import type { ToolCall } from "../../core/session/track-tool-calls.ts";
import {
  renderingHeader,
  oneLineHeader,
  toolViewFor,
  UNKNOWN_TOOL_CALL,
  type PresentationContext,
} from "../element-view/index.ts";
import type { EntryContent, ToolResult } from "../element/index.ts";
import { TOOL_RESULT_ERROR_GLYPH, TOOL_RESULT_GLYPH } from "../style/index.ts";
import { jsonLength } from "../payload.ts";
import { elementsBody, joinedHeader } from "./element-bodies.ts";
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
  render: (
    entry,
    { results, anyFailed },
    toolCalls,
    levelOf,
    { style, maxChars },
  ) => ({
    header: joinedHeader(
      [
        toolResultSummary(results, anyFailed, entryCwd(entry), toolCalls, {
          style,
          maxChars,
        }),
      ],
      maxChars,
    ),
    // A result keeps only its "result" blocks: its call's row carries the
    // call's body.
    ...elementsBody(
      results.map((result) => {
        const call = toolCalls.get(result.toolUseId) ?? UNKNOWN_TOOL_CALL;
        return {
          kind: toolKind(toolCalls, result.toolUseId),
          render: (level) => {
            const rendering = toolViewFor(call.name).render(
              call.input,
              level,
              { cwd: entryCwd(entry), style, toolName: call.name },
              result,
            );
            return rendering.level === "collapsed" ||
              rendering.level === "expanded"
              ? {
                  ...rendering,
                  body: rendering.body.filter(
                    (block) => block.kind === "result",
                  ),
                }
              : rendering;
          },
        };
      }),
      levelOf,
      maxChars,
    ),
  }),
};

/** The one-line result header of the entry's first (failed, if any)
 *  result, marked failed per `isError` (any result block failed). The
 *  entry's `toolUseResult` is the live `tool_use_result` (pinned by
 *  tests/sdk/ask-user-question.test.ts, 4.1). */
function toolResultSummary(
  results: readonly ToolResult[],
  isError: boolean,
  cwd: string | undefined,
  toolCalls: ReadonlyMap<string, ToolCall>,
  { style, maxChars }: PresentationContext,
): string {
  // A failed entry shows its failure, wherever the failing block is.
  const first =
    (isError ? results.find((r) => r.isError) : undefined) ?? results[0];
  const call =
    (first === undefined ? undefined : toolCalls.get(first.toolUseId)) ??
    UNKNOWN_TOOL_CALL;
  const header =
    renderingHeader(
      toolViewFor(call.name).render(
        call.input,
        "one-line",
        { cwd, style, toolName: call.name },
        first,
      ),
    ) ?? {};
  return oneLineHeader(call.name, header, isError, maxChars);
}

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
