/** Elements from SDK messages and session entries. */

import type { SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import type { BetaMessage } from "@anthropic-ai/sdk/resources/beta/messages/messages.mjs";
import {
  interruptMarkerText,
  type UserTextKind,
} from "../../core/session/entry-predicates.ts";
import type { SessionEntry } from "../../core/session/file.ts";
import {
  hookOutputOf,
  type MalformedHookOutput,
} from "../../core/session/hook-output.ts";
import type { ToolCall } from "../../core/session/track-tool-calls.ts";
import type {
  ApiMessageFacts,
  AssistantTextElement,
  AttachmentElement,
  HookOutputElement,
  InterruptMarkerElement,
  ThinkingElement,
  ToolElement,
  UserTurnPartElement,
} from "./element.ts";
import { type AttachmentContent, userContent } from "./entry-content.ts";
import { userTurnParts } from "./sdk-render.ts";

/** What an assistant message's elements know beyond the message. */
export interface AssistantMessageFacts {
  /** The agent's cwd (calls' paths abbreviate against it). */
  readonly cwd: string | undefined;
  /** The input's own duration (an entry's: its timestamp minus the
   *  previous record's), given to its thinking blocks. */
  readonly thinkingSeconds: number | undefined;
}

/** One entry's (or SDK message's) elements: thinking, text and calls (no
 *  results, no hook contexts) in block order, each with the message's
 *  facts; redacted thinking (empty text, and `redacted_thinking` blocks)
 *  is built, not dropped. */
export function assistantElements(
  message: BetaMessage,
  facts: AssistantMessageFacts,
): (ThinkingElement | AssistantTextElement | ToolElement)[] {
  const apiMessageFacts: ApiMessageFacts = {
    id: message.id,
    usage: message.usage,
    stopReason: message.stop_reason,
  };
  const thinkingSeconds =
    facts.thinkingSeconds === undefined
      ? {}
      : { thinkingSeconds: facts.thinkingSeconds };
  return message.content.flatMap(
    (block): (ThinkingElement | AssistantTextElement | ToolElement)[] => {
      switch (block.type) {
        case "thinking":
          return [
            {
              kind: "thinking",
              text: block.thinking,
              ...thinkingSeconds,
              apiMessageFacts,
            },
          ];
        case "redacted_thinking":
          return [
            { kind: "thinking", text: "", ...thinkingSeconds, apiMessageFacts },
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
              cwd: facts.cwd,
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
    },
  );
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

/** A user message's elements: its interrupt marker alone when
 *  `interruptMarkerText` recognises one, else its parts. */
export function userMessageElements(
  userMessage: SessionEntry | SDKUserMessage,
  textKind: UserTextKind,
): (InterruptMarkerElement | UserTurnPartElement)[] {
  const marker = interruptMarkerText(userMessage);
  if (marker !== undefined) {
    return [{ kind: "interruptMarker", text: marker }];
  }
  const content = userContent(userMessage);
  return content === undefined
    ? []
    : userTurnParts(content).map((part) => ({
        kind: "userTurnPart",
        part,
        textKind,
      }));
}
