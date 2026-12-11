/** Elements from SDK messages and session entries. */

import type { BetaMessage } from "@anthropic-ai/sdk/resources/beta/messages/messages.mjs";
import { extractTextContent } from "../../core/generated/text.ts";
import { isRecord } from "../../core/generated/util.ts";
import { renderAttachmentEntry } from "../../core/api-messages/render-attachment.ts";
import {
  hasText,
  interruptMarkerText,
  isPromptEntry,
  toolResultOnly,
  type UserTextKind,
} from "../../core/session/entry-predicates.ts";
import {
  compactionMetadata,
  messageContent,
  queuedCommandPrompt,
  submittedEntryId,
  type SessionEntry,
} from "../../core/session/file.ts";
import {
  hookOutputOf,
  type MalformedHookOutput,
} from "../../core/session/hook-output.ts";
import type { ToolCall } from "../../core/session/track-tool-calls.ts";
import type {
  ApiMessageFacts,
  ThinkingTime,
  AssistantElement,
  EntryElement,
  AttachmentElement,
  HookOutputElement,
  InterruptMarkerElement,
  ToolElement,
  ToolResult,
  ToolResultElement,
  UserTurnPartElement,
} from "./element.ts";
import { entryApiMessage, otherSummary, userContent } from "./entry-readers.ts";
import { toolResultsOfContent } from "./tool-results-of-content.ts";
import {
  type UserTurnPart,
  userTurnParts,
  userTurnPartsFromText,
} from "./user-turn-parts.ts";

/** The call a result renders through when its call is unknown (a stream
 *  joined mid-turn, a resumed session's earlier calls). */
export const UNKNOWN_TOOL_CALL: ToolCall = { name: "tool", input: undefined };

/** Facts about a record that its stream supplies, not the record itself:
 *  the agent's cwd there, and the time since the record it follows.
 *  ApiMessageFacts, by contrast, are what the API message says about
 *  itself (id, usage, stop reason). */
export interface StreamFacts {
  /** The agent's cwd (calls' paths abbreviate against it). */
  readonly cwd: string | undefined;
  /** Its thinking blocks' time: still-thinking for a stream; thought,
   *  with the record's own duration (`entryThinkingSeconds` for a session
   *  entry), for a finished message. */
  readonly thinkingTime: ThinkingTime;
}

export function apiMessageFactsOf(message: BetaMessage): ApiMessageFacts {
  return {
    id: message.id,
    usage: message.usage,
    stopReason: message.stop_reason,
  };
}

/** One entry's (or SDK message's) elements: thinking, text and calls (no
 *  results, no hook contexts) in block order, each with the message's
 *  facts; redacted thinking (empty or whitespace text, and
 *  `redacted_thinking` blocks) is built, not dropped. */
export function assistantElements(
  message: BetaMessage,
  streamFacts: StreamFacts,
): AssistantElement[] {
  const apiMessageFacts = apiMessageFactsOf(message);
  return message.content.flatMap((block): AssistantElement[] => {
    switch (block.type) {
      case "thinking":
        return [
          {
            kind: "thinking",
            text: block.thinking,
            thinkingTime: streamFacts.thinkingTime,
            apiMessageFacts,
          },
        ];
      case "redacted_thinking":
        return [
          {
            kind: "thinking",
            text: "",
            thinkingTime: streamFacts.thinkingTime,
            apiMessageFacts,
          },
        ];
      case "text":
        return [{ kind: "assistantText", text: block.text, apiMessageFacts }];
      case "tool_use":
        return [
          {
            kind: "tool",
            toolCallId: block.id,
            apiMessageFacts,
            call: { name: block.name, input: block.input },
            cwd: streamFacts.cwd,
            hookOutputs: [],
          },
        ];
      case "server_tool_use":
      case "web_search_tool_result":
      case "web_fetch_tool_result":
      case "advisor_tool_result":
      case "code_execution_tool_result":
      case "bash_code_execution_tool_result":
      case "text_editor_code_execution_tool_result":
      case "tool_search_tool_result":
      case "mcp_tool_use":
      case "mcp_tool_result":
      case "container_upload":
      case "compaction":
      case "fallback":
      case "mcp_tool_listing":
        return [];
    }
    // A declared variant missing above fails to compile here; a block
    // type the runtime API sends beyond the declared union lands here.
    const undeclaredBlock: never = block;
    void undeclaredBlock;
    return [];
  });
}

/** A call's element built apart from the API message that made it (a
 *  permission request, a result printed apart from its call), before any
 *  hook output. */
export function toolElementWithoutApiMessage(
  toolCallId: string,
  call: ToolCall,
  cwd: string | undefined,
  result?: ToolResult,
): ToolElement {
  return {
    kind: "tool",
    toolCallId,
    apiMessageFacts: undefined,
    call,
    cwd,
    ...(result === undefined ? {} : { result }),
    hookOutputs: [],
  };
}

/** The attachment entry's element: a hook output with its call, else the
 *  attachment itself (with why, when it is a malformed hook output). */
function attachmentElement(
  entry: SessionEntry,
  callOf: (toolCallId: string) => ToolCall | undefined,
): HookOutputElement | AttachmentElement {
  const payload: unknown = entry.attachment;
  const wireTexts = renderAttachmentEntry(entry)?.texts;
  const attachment = (
    malformedHookOutput: MalformedHookOutput | undefined,
  ): AttachmentElement => ({
    kind: "attachment",
    // The entry's type when the payload names none (a malformed entry).
    type:
      isRecord(payload) && typeof payload.type === "string"
        ? payload.type
        : "attachment",
    payload,
    wireTexts,
    malformedHookOutput,
  });
  return hookOutputOf(payload).match(
    (hookOutput): HookOutputElement | AttachmentElement =>
      hookOutput === undefined
        ? attachment(undefined)
        : {
            kind: "hookOutput",
            hookOutput,
            call: callOf(hookOutput.toolUseId),
            wireTexts,
          },
    attachment,
  );
}

/** A user message's elements: its interrupt marker alone when it has one
 *  (`interruptMarkerText`), else its parts. */
export function userMessageElements(
  parts: readonly UserTurnPart[],
  interruptMarker: string | undefined,
  textKind: UserTextKind,
): (InterruptMarkerElement | UserTurnPartElement)[] {
  return interruptMarker !== undefined
    ? [{ kind: "interruptMarker", text: interruptMarker }]
    : parts.map((part) => ({ kind: "userTurnPart", part, textKind }));
}

/** The entry's elements, in order; empty when it has none (a sink
 *  that needs a row gives it `entryPlaceholder`). By entry type, then the
 *  type's own discriminant: a system entry is a compact boundary, a local
 *  command or other; a user entry a compact summary, a prompt
 *  (isPromptEntry), results or text; an attachment a steer's prompt
 *  (its queued_command) or an attachment; an assistant entry its
 *  message's elements. Anything else, or a malformed entry, is other. A
 *  user entry gives its turn's elements, then a toolResult per result.
 *  Its cwd is the entry's. */
export function entryElements(
  entry: SessionEntry,
  thinkingSeconds: number | undefined,
  callOf: (toolCallId: string) => ToolCall | undefined,
): readonly EntryElement[] {
  const cwd = typeof entry.cwd === "string" ? entry.cwd : undefined;
  const content = entry.type === "user" ? userContent(entry) : undefined;
  const resultElements = (): ToolResultElement[] =>
    content === undefined
      ? []
      : toolResultsOfContent(content, entry.toolUseResult).map((result) => ({
          kind: "toolResult",
          call: callOf(result.toolUseId) ?? UNKNOWN_TOOL_CALL,
          cwd,
          result,
        }));
  const userTurnElements = (
    parts: readonly UserTurnPart[],
    textKind: UserTextKind,
  ): EntryElement[] => [
    ...userMessageElements(parts, interruptMarkerText(entry), textKind),
    ...resultElements(),
  ];
  const otherElements = (): EntryElement[] => [
    { kind: "other", summary: otherSummary(entry) },
  ];
  // A steer's attachment is the prompt verbatim; a `/command` is never
  // steered (tests/sdk/steer-slash-command.test.ts), so no expansion.
  const steeredPrompt = queuedCommandPrompt(entry);
  switch (entry.type) {
    case "system":
      if (entry.subtype === "compact_boundary") {
        const { trigger, preTokens, postTokens } = compactionMetadata(entry);
        return [{ kind: "compactBoundary", trigger, preTokens, postTokens }];
      }
      if (
        entry.subtype === "local_command" &&
        typeof entry.content === "string"
      ) {
        // A refused command's line is the prompt the user sent, as typed
        // (`/name args`, tests/sdk/refused-slash-command.test.ts).
        const refusedCommand =
          submittedEntryId(entry) === undefined
            ? undefined
            : /^(\S+)\s*([\s\S]*)$/.exec(entry.content.trim());
        return refusedCommand
          ? userMessageElements(
              [
                {
                  kind: "slashCommand",
                  command: refusedCommand[1]!,
                  args: refusedCommand[2]!,
                },
              ],
              interruptMarkerText(entry),
              "prompt",
            )
          : userMessageElements(
              userTurnPartsFromText(entry.content),
              interruptMarkerText(entry),
              "injected",
            );
      }
      return otherElements();
    case "user":
      if (entry.isCompactSummary === true) {
        return [
          {
            kind: "compactSummary",
            text: extractTextContent(messageContent(entry)),
          },
        ];
      }
      if (isPromptEntry(entry)) {
        return userTurnElements(
          content === undefined ? [] : userTurnParts(content),
          "prompt",
        );
      }
      if (content === undefined) {
        return otherElements();
      }
      if (toolResultOnly(entry)) {
        return resultElements();
      }
      return hasText(entry)
        ? userTurnElements(userTurnParts(content), "injected")
        : otherElements();
    case "attachment":
      return steeredPrompt !== undefined
        ? userTurnElements([{ kind: "prompt", text: steeredPrompt }], "prompt")
        : [attachmentElement(entry, callOf)];
    case "assistant": {
      const betaMessage = entryApiMessage(entry);
      return betaMessage === undefined
        ? otherElements()
        : assistantElements(betaMessage, {
            cwd,
            thinkingTime: { kind: "thought", seconds: thinkingSeconds },
          });
    }
    case undefined:
    default:
      return otherElements();
  }
}
