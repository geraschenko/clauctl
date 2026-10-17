/**
 * Entry views: a session entry's tree row — a glyph (glyphs.ts vocabulary),
 * a rendering of its shown elements and an approximate size in
 * model-visible chars — shared by `format tree`, `/tree` and `format
 * entries` (docs/specs/entry-views.md). Classified once by `entryContent`;
 * the rendering's header joins the block views' one-line headers.
 */

import { isRecord } from "../../core/generated/util.ts";
import {
  hookAdditionalContext,
  queuedCommandPrompt,
  messageContent,
  type SessionEntry,
} from "../../core/session/file.ts";
import { contentBlocks } from "../../core/generated/text.ts";
import {
  ASSISTANT_GLYPH,
  ATTACHMENT_GLYPH,
  COMPACT_BOUNDARY_GLYPH,
  COMPACT_SUMMARY_GLYPH,
  OTHER_ENTRY_GLYPH,
  TOOL_CALL_GLYPH,
  TOOL_RESULT_ERROR_GLYPH,
  TOOL_RESULT_GLYPH,
  USER_BUT_NON_HUMAN_GLYPH,
  USER_GLYPH,
} from "../glyphs.ts";
import { oneLinePrefix, truncateText } from "../../core/generated/text.ts";
import { PLAIN_STYLE } from "../style.ts";
import type { RenderToolResult } from "../render-types.ts";
import type { ToolCall } from "../../core/session/track-tool-calls.ts";
import { blockElementKind, type ElementKind } from "./element-kind.ts";
import type { ExpansionLevel, ShownLevel } from "./expansion-level.ts";
import type { ViewBlock, ViewRendering } from "./view-rendering.ts";
import { attachmentRendering } from "./attachment-view/index.ts";
import { entryContent, type EntryContent } from "./entry-content.ts";
import { jsonLength, recordCharCount } from "./payload.ts";
import { textRendering, thinkingSummary } from "./text-view.ts";
import { oneLineHeader, toolViewFor } from "./tool-view/index.ts";
import { userTurnElementKind, userTurnRendering } from "./user-turn-view.ts";

export interface EntryView<C extends EntryContent> {
  /** Reads content for the variants: failed result, thinking-only
   *  assistant, attachment rendered to nothing. */
  glyph(content: C): string;
  /** One line joining the one-line headers of the entry's shown
   *  elements, cut to `maxChars`. Reads the raw entry for its cwd (tool
   *  headers abbreviate paths). */
  // TDC: why not render instead of header?
  header(
    entry: SessionEntry,
    content: C,
    toolCalls: ReadonlyMap<string, ToolCall>,
    maxChars: number,
  ): string;
  /** Model-visible chars; reads the raw entry where content loses detail
   *  (non-text tool-result parts). */
  size(entry: SessionEntry, content: C): number;
}

type EntryViews = {
  readonly [K in EntryContent["kind"]]: EntryView<
    Extract<EntryContent, { kind: K }>
  >;
};

/** An entry with at least one shown element (`shownEntry`): what a tree
 *  needs to place its row before rendering it at the row's width. */
export interface ShownEntry {
  readonly entry: SessionEntry;
  /** Describes the whole entry, hidden elements included. */
  readonly glyph: string;
  readonly size: number;
  /** The entry's content restricted to its shown elements. */
  readonly shown: EntryContent;
}

function recordBlocks(entry: SessionEntry): Record<string, unknown>[] {
  return contentBlocks(messageContent(entry)).filter(isRecord);
}

/** Chars of the message's text: a string content, or its text blocks —
 *  summed, never joined. */
function messageTextLength(entry: SessionEntry): number {
  const content = messageContent(entry);
  if (typeof content === "string") {
    return content.length;
  }
  let length = 0;
  for (const block of contentBlocks(content)) {
    if (
      isRecord(block) &&
      block.type === "text" &&
      typeof block.text === "string"
    ) {
      length += block.text.length;
    }
  }
  return length;
}

function toolResultBlocks(entry: SessionEntry): Record<string, unknown>[] {
  return recordBlocks(entry).filter((block) => block.type === "tool_result");
}

/** The call a result renders through when its call is unknown (a stream
 *  joined mid-turn, a resumed session's earlier calls). */
export const UNKNOWN_TOOL_CALL: ToolCall = { name: "tool", input: undefined };

function entryCwd(entry: SessionEntry): string | undefined {
  return typeof entry.cwd === "string" ? entry.cwd : undefined;
}

/** The one-line result header of the entry's first (failed, if any)
 *  result, marked failed per `isError` (any result block failed). The entry's
 *  `toolUseResult` is the live `tool_use_result` (pinned by
 *  tests/sdk/ask-user-question.test.ts, 4.1). */
function toolResultSummary(
  results: readonly RenderToolResult[],
  isError: boolean,
  cwd: string | undefined,
  toolCalls: ReadonlyMap<string, ToolCall>,
  maxChars: number,
): string {
  // A failed entry shows its failure, wherever the failing block is.
  const first =
    (isError ? results.find((r) => r.isError) : undefined) ?? results[0];
  const call =
    (first === undefined ? undefined : toolCalls.get(first.toolCallId)) ??
    UNKNOWN_TOOL_CALL;
  const { header } = toolViewFor(call.name).render(
    call.input,
    "one-line",
    { cwd, style: PLAIN_STYLE, toolName: call.name },
    first,
  );
  return oneLineHeader(call.name, header, isError, maxChars);
}

/** A result's content is a string or text blocks; anything else counts by
 *  its JSON. */
function toolResultSize(entry: SessionEntry): number {
  let size = 0;
  for (const block of toolResultBlocks(entry)) {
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

function assistantSize(entry: SessionEntry): number {
  const content = messageContent(entry);
  let size = typeof content === "string" ? content.length : 0;
  for (const block of recordBlocks(entry)) {
    if (block.type === "thinking" && typeof block.thinking === "string") {
      size += block.thinking.length;
    } else if (block.type === "text" && typeof block.text === "string") {
      size += block.text.length;
    } else if (block.type === "tool_use") {
      size += recordCharCount(block.input);
    }
  }
  return size;
}

const ENTRY_VIEWS: EntryViews = {
  compactBoundary: {
    glyph: () => COMPACT_BOUNDARY_GLYPH,
    header: (_entry, { preTokens }) =>
      typeof preTokens === "number"
        ? `[compaction: ${Math.round(preTokens / 1000)}k tokens]`
        : "[compaction]",
    size: () => 0,
  },
  compactSummary: {
    glyph: () => COMPACT_SUMMARY_GLYPH,
    header: (_entry, { text }, _toolCalls, maxChars) =>
      textRendering(text, "plain", "one-line", { maxChars }).header ?? "",
    size: messageTextLength,
  },
  userTurn: {
    glyph: ({ textKind }) => {
      switch (textKind) {
        case "prompt":
          return USER_GLYPH;
        case "injected":
          return USER_BUT_NON_HUMAN_GLYPH;
      }
    },
    header: (_entry, { views }, _toolCalls, maxChars) =>
      oneLinePrefix(
        views
          .map(
            (view) =>
              userTurnRendering(view, "one-line", { maxChars }).header ?? "",
          )
          .join(" "),
        maxChars,
      ),
    size: (entry) =>
      queuedCommandPrompt(entry)?.length ?? messageTextLength(entry),
  },
  assistant: {
    glyph: ({ message, thinkingOnly }) =>
      message.content.some((block) => block.type === "toolCall")
        ? TOOL_CALL_GLYPH
        : thinkingOnly
          ? OTHER_ENTRY_GLYPH
          : ASSISTANT_GLYPH,
    header(entry, { message, abnormalStopReason }, _toolCalls, maxChars) {
      const parts: string[] = [];
      const texts: string[] = [];
      for (const block of message.content) {
        if (block.type === "thinking") {
          parts.push(
            thinkingSummary(
              textRendering(block.thinking, "thinking", "one-line", {
                maxChars,
              }).header,
            ),
          );
        } else if (block.type === "toolCall") {
          const { header } = toolViewFor(block.name).render(
            block.arguments,
            "one-line",
            { cwd: entryCwd(entry), style: PLAIN_STYLE, toolName: block.name },
          );
          parts.push(oneLineHeader(block.name, header, false, maxChars));
        } else {
          texts.push(block.text);
        }
      }
      const text =
        textRendering(texts.join("\n"), "markdown", "one-line", { maxChars })
          .header ?? "";
      if (text !== "") {
        parts.push(text);
      } else if (abnormalStopReason !== undefined) {
        parts.push(`(${abnormalStopReason})`);
      }
      return parts.length === 0 ? "(no content)" : parts.join(" ");
    },
    size: assistantSize,
  },
  toolResults: {
    glyph: ({ anyFailed }) =>
      anyFailed ? TOOL_RESULT_ERROR_GLYPH : TOOL_RESULT_GLYPH,
    header: (entry, { results, anyFailed }, toolCalls, maxChars) =>
      toolResultSummary(
        results,
        anyFailed,
        entryCwd(entry),
        toolCalls,
        maxChars,
      ),
    size: toolResultSize,
  },
  attachment: {
    // An attachment the CLI renders to nothing shows `·`. Entry-local: a
    // tail `*_reminder_sent` record is re-sent on the next request
    // (docs/specs/api-messages.md edge cases) but still shows `·`.
    glyph: ({ wireTexts }) =>
      wireTexts === undefined ? OTHER_ENTRY_GLYPH : ATTACHMENT_GLYPH,
    header: (_entry, { type, payload, wireTexts }, _toolCalls, maxChars) =>
      attachmentRendering(type, payload, wireTexts, "one-line", { maxChars })
        .header ?? type,
    // Sized by what the attachment puts on the wire
    // (docs/specs/api-messages.md criterion 5).
    size: (_entry, { wireTexts }) =>
      (wireTexts ?? []).reduce((size, text) => size + text.length, 0),
  },
  other: {
    glyph: () => OTHER_ENTRY_GLYPH,
    header: (_entry, { summary }, _toolCalls, maxChars) =>
      oneLinePrefix(summary, maxChars),
    size: () => 0,
  },
};

function toolKind(
  toolCalls: ReadonlyMap<string, ToolCall>,
  toolCallId: string,
): ElementKind {
  return {
    kind: "tool",
    name: (toolCalls.get(toolCallId) ?? UNKNOWN_TOOL_CALL).name,
  };
}

/** A hook context is its call's element; any other attachment its own. */
function attachmentKind(
  content: Extract<EntryContent, { kind: "attachment" }>,
  toolCalls: ReadonlyMap<string, ToolCall>,
): ElementKind {
  const hookContext = hookAdditionalContext(content.payload);
  return hookContext === undefined
    ? { kind: "attachment", type: content.type }
    : toolKind(toolCalls, hookContext.toolUseId);
}

/** The content with only its shown elements (levelOf not hidden);
 *  undefined when none is shown and no abnormal stop shows the entry. An
 *  absorbed element takes its absorber's kind: a result or hook context
 *  its call's `tool:<Name>` (a steer is already a prompt userTurn). An
 *  entry without elements (no views, blocks or id-carrying results) counts
 *  as one element of its default kind. */
function shownContent(
  content: EntryContent,
  toolCalls: ReadonlyMap<string, ToolCall>,
  levelOf: (kind: ElementKind) => ExpansionLevel,
): EntryContent | undefined {
  const isShown = (kind: ElementKind): boolean => levelOf(kind) !== "hidden";
  switch (content.kind) {
    case "compactBoundary":
    case "compactSummary":
    case "other":
      return isShown({ kind: content.kind }) ? content : undefined;
    case "attachment":
      return isShown(attachmentKind(content, toolCalls)) ? content : undefined;
    case "userTurn": {
      if (content.views.length === 0) {
        return isShown({ kind: content.textKind }) ? content : undefined;
      }
      const views = content.views.filter((view) =>
        isShown(userTurnElementKind(view, content.textKind)),
      );
      return views.length === 0 ? undefined : { ...content, views };
    }
    case "assistant": {
      if (content.message.content.length === 0) {
        return isShown({ kind: "assistantText" }) ||
          content.abnormalStopReason !== undefined
          ? content
          : undefined;
      }
      const blocks = content.message.content.filter((block) =>
        isShown(blockElementKind(block)),
      );
      return blocks.length === 0 && content.abnormalStopReason === undefined
        ? undefined
        : { ...content, message: { ...content.message, content: blocks } };
    }
    case "toolResults": {
      if (content.results.length === 0) {
        return isShown({ kind: "tool", name: UNKNOWN_TOOL_CALL.name })
          ? content
          : undefined;
      }
      const results = content.results.filter((result) =>
        isShown(toolKind(toolCalls, result.toolCallId)),
      );
      if (results.length === 0) {
        return undefined;
      }
      // anyFailed also counts id-less blocks, which no result carries.
      return results.length === content.results.length
        ? content
        : { ...content, results, anyFailed: results.some((r) => r.isError) };
    }
  }
}

/** The body and `nextLevelShowsMore` of a rendering at some level. */
type ElementBody = Pick<ViewRendering<unknown>, "body" | "nextLevelShowsMore">;

/** The bodies of `shown`'s elements, each at its level (coalesced renders
 *  as one-line), one-line and collapsed lines cut to `maxChars` (expanded
 *  and conversation lines stay whole); a result keeps only its "result"
 *  blocks (its call's row carries the call's body). */
function entryBody(
  entry: SessionEntry,
  shown: EntryContent,
  toolCalls: ReadonlyMap<string, ToolCall>,
  levelOf: (kind: ElementKind) => ExpansionLevel,
  maxChars: number,
): ElementBody {
  const context = { maxChars };
  const bodies: ElementBody[] = [];
  const add = (
    kind: ElementKind,
    render: (level: ShownLevel) => ElementBody,
  ): void => {
    const level = levelOf(kind);
    if (level === "hidden") {
      return;
    }
    const { body, nextLevelShowsMore } = render(
      level === "coalesced" ? "one-line" : level,
    );
    bodies.push({
      body:
        level === "expanded"
          ? body
          : body.map((block) => cutBlock(block, maxChars)),
      nextLevelShowsMore,
    });
  };
  switch (shown.kind) {
    case "compactSummary":
      add({ kind: "compactSummary" }, (level) =>
        textRendering(shown.text, "plain", level, context),
      );
      break;
    case "userTurn":
      for (const view of shown.views) {
        add(userTurnElementKind(view, shown.textKind), (level) =>
          userTurnRendering(view, level, context),
        );
      }
      break;
    case "assistant":
      for (const block of shown.message.content) {
        add(blockElementKind(block), (level) => {
          switch (block.type) {
            case "thinking":
              return textRendering(block.thinking, "thinking", level, context);
            case "text":
              return textRendering(block.text, "markdown", level, context);
            case "toolCall":
              return toolViewFor(block.name).render(block.arguments, level, {
                cwd: entryCwd(entry),
                style: PLAIN_STYLE,
                toolName: block.name,
              });
          }
        });
      }
      break;
    case "toolResults":
      for (const result of shown.results) {
        const call = toolCalls.get(result.toolCallId) ?? UNKNOWN_TOOL_CALL;
        add(toolKind(toolCalls, result.toolCallId), (level) => {
          const rendering = toolViewFor(call.name).render(
            call.input,
            level,
            { cwd: entryCwd(entry), style: PLAIN_STYLE, toolName: call.name },
            result,
          );
          return {
            body: rendering.body.filter((block) => block.kind === "result"),
            nextLevelShowsMore: rendering.nextLevelShowsMore,
          };
        });
      }
      break;
    case "attachment":
      add(attachmentKind(shown, toolCalls), (level) =>
        attachmentRendering(
          shown.type,
          shown.payload,
          shown.wireTexts,
          level,
          context,
        ),
      );
      break;
    case "compactBoundary":
    case "other":
      break;
  }
  return {
    body: bodies.flatMap(({ body }) => body),
    nextLevelShowsMore: bodies.some((body) => body.nextLevelShowsMore),
  };
}

/** A block with each line cut to `maxChars`; a conversation block is never
 *  cut (ViewBlock.isConversation). */
function cutBlock(block: ViewBlock, maxChars: number): ViewBlock {
  return block.isConversation === true
    ? block
    : {
        ...block,
        text: block.text
          .split("\n")
          .map((line) => truncateText(line, maxChars))
          .join("\n"),
      };
}

/** The entry with only its shown elements (`entryContent`, then
 *  `levelOf`); undefined when every element is hidden and no abnormal stop
 *  shows the entry. */
export function shownEntry(
  entry: SessionEntry,
  toolCalls: ReadonlyMap<string, ToolCall>,
  levelOf: (kind: ElementKind) => ExpansionLevel,
): ShownEntry | undefined {
  const content = entryContent(entry);
  const shown = shownContent(content, toolCalls, levelOf);
  if (shown === undefined) {
    return undefined;
  }
  const view = entryView(content);
  return {
    entry,
    glyph: view.glyph(content),
    size: view.size(entry, content),
    shown,
  };
}

/** The shown elements at their levels, at a text column `maxChars` wide:
 *  the header joins their one-line headers; the body holds their blocks,
 *  one-line and collapsed lines cut to `maxChars`. */
export function entryRendering(
  { entry, shown }: ShownEntry,
  toolCalls: ReadonlyMap<string, ToolCall>,
  levelOf: (kind: ElementKind) => ExpansionLevel,
  maxChars: number,
): ViewRendering<string> {
  return {
    // A view's header can exceed maxChars by one per joined part.
    header: truncateText(
      entryView(shown).header(entry, shown, toolCalls, maxChars),
      maxChars,
    ),
    ...entryBody(entry, shown, toolCalls, levelOf, maxChars),
  };
}

function entryView(content: EntryContent): EntryView<EntryContent> {
  // The mapped EntryViews type pairs each kind with its view; TypeScript
  // cannot correlate the two through the union, hence the widening.
  return ENTRY_VIEWS[content.kind] as EntryView<EntryContent>;
}
