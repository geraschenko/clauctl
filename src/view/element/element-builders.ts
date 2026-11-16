/** Elements from SDK messages and session entries. */

import type { BetaMessage } from "@anthropic-ai/sdk/resources/beta/messages/messages.mjs";
import type { UserTextKind } from "../../core/session/entry-predicates.ts";
import type { SessionEntry } from "../../core/session/file.ts";
import {
  hookOutputOf,
  type MalformedHookOutput,
} from "../../core/session/hook-output.ts";
import type { ToolCall } from "../../core/session/track-tool-calls.ts";
import type {
  ApiMessageFacts,
  ThinkingTime,
  AssistantElement,
  Element,
  AttachmentElement,
  HookOutputElement,
  InterruptMarkerElement,
  ToolElement,
  ToolResult,
  ToolResultElement,
  UserTurnPartElement,
} from "./element.ts";
import { type AttachmentContent, entryContent } from "./entry-content.ts";
import type { UserTurnPart } from "./user-turn-parts.ts";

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

function apiMessageFactsOf(message: BetaMessage): ApiMessageFacts {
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

/** The attachment's element: a hook output with its call, else the
 *  attachment itself (with why, when it is a malformed hook output). */
export function attachmentElement(
  content: AttachmentContent,
  callOf: (toolCallId: string) => ToolCall | undefined,
): HookOutputElement | AttachmentElement {
  const attachment = (
    malformedHookOutput: MalformedHookOutput | undefined,
  ): AttachmentElement => ({
    kind: "attachment",
    type: content.type,
    payload: content.payload,
    wireTexts: content.wireTexts,
    malformedHookOutput,
  });
  return hookOutputOf(content.payload).match(
    (hookOutput): HookOutputElement | AttachmentElement =>
      hookOutput === undefined
        ? attachment(undefined)
        : {
            kind: "hookOutput",
            hookOutput,
            call: callOf(hookOutput.toolUseId),
            wireTexts: content.wireTexts,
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

/** The entry's elements, never none: an entry without any gets an empty
 *  element of its default kind (an empty AssistantTextElement; a
 *  ToolResultElement of UNKNOWN_TOOL_CALL for id-less results; an empty
 *  prompt part with the turn's textKind). Its cwd is the entry's. */
export function entryElements(
  entry: SessionEntry,
  thinkingSeconds: number | undefined,
  callOf: (toolCallId: string) => ToolCall | undefined,
): readonly [Element, ...Element[]] {
  const cwd = typeof entry.cwd === "string" ? entry.cwd : undefined;
  const content = entryContent(entry);
  switch (content.kind) {
    case "compactBoundary":
      return [
        {
          kind: "compactBoundary",
          trigger: content.trigger,
          preTokens: content.preTokens,
          postTokens: content.postTokens,
        },
      ];
    case "compactSummary":
      return [{ kind: "compactSummary", text: content.text }];
    case "userTurn":
      return orDefault(
        userMessageElements(
          content.parts,
          content.interruptMarker,
          content.textKind,
        ),
        {
          kind: "userTurnPart",
          part: { kind: "prompt", text: "" },
          textKind: content.textKind,
        },
      );
    case "assistant":
      return orDefault<Element>(
        assistantElements(content.betaMessage, {
          cwd,
          thinkingTime: { kind: "thought", seconds: thinkingSeconds },
        }),
        {
          kind: "assistantText",
          text: "",
          apiMessageFacts: apiMessageFactsOf(content.betaMessage),
        },
      );
    case "toolResults":
      return orDefault(
        content.results.map((result): ToolResultElement => ({
          kind: "toolResult",
          call: callOf(result.toolUseId) ?? UNKNOWN_TOOL_CALL,
          cwd,
          result,
        })),
        {
          kind: "toolResult",
          call: UNKNOWN_TOOL_CALL,
          cwd,
          result: {
            toolUseId: "",
            content: "",
            isError: false,
            toolUseResult: undefined,
          },
        },
      );
    case "attachment":
      return [attachmentElement(content, callOf)];
    case "other":
      return [{ kind: "other", summary: content.summary }];
  }
}

function orDefault<E>(elements: readonly E[], empty: E): readonly [E, ...E[]] {
  const [first, ...rest] = elements;
  return first === undefined ? [empty] : [first, ...rest];
}
