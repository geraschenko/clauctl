/** Elements: the pieces of a conversation a presentation can show, as
 *  data. Builders (element-builders.ts) make them from SDK messages and
 *  session entries; `elementLevel` levels them and `elementView` renders
 *  them. */

import type {
  BetaToolResultBlockParam,
  BetaUsage,
} from "@anthropic-ai/sdk/resources/beta/messages/messages.mjs";
import type { ReadonlyDeep } from "type-fest";
import type {
  PermissionRequest,
  PermissionResolution,
  TrackerAnomaly,
} from "../../core/protocol/index.ts";
import type { UserTextKind } from "../../core/session/entry-predicates.ts";
import type {
  HookOutput,
  MalformedHookOutput,
} from "../../core/session/hook-output.ts";
import type { CompactionMetadata } from "../../core/session/file.ts";
import type { MessageControl } from "../../core/session/messages.ts";
import type { ToolCall } from "../../core/session/track-tool-calls.ts";
import type { UserTurnPart } from "./user-turn-parts.ts";

/** A tool call's result: what the agent was told, and the CLI's
 *  structured output when attributable to this result. */
export interface ToolResult {
  readonly toolUseId: string;
  /** As sent: `BetaToolResultBlockParam["content"]` (text, image,
   *  search result, document, tool reference, browser state). An absent
   *  wire `content` builds as "". */
  readonly content: ReadonlyDeep<
    NonNullable<BetaToolResultBlockParam["content"]>
  >;
  readonly isError: boolean;
  /** The wire's `tool_use_result`: the SDK's per-tool output (the
   *  *Output types in `@anthropic-ai/claude-agent-sdk/sdk-tools.js`),
   *  untrusted, so views check the fields they read. Undefined unless the
   *  message has exactly one result block. */
  readonly toolUseResult: unknown;
}

/** One piece of a conversation a presentation can show, as data: every
 *  fact any input (SDK messages, session entries) offers about it. A
 *  streaming update replaces an element; nothing mutates one. */
export type Element = EntryElement | NoticeElement | ControlElement;

/** What a session entry builds (`entryElements`). The tree and entry rows
 *  take only these. */
export type EntryElement =
  | ThinkingElement
  | AssistantTextElement
  | ToolElement
  | ToolResultElement
  | UserTurnPartElement
  | InterruptMarkerElement
  | AttachmentElement
  | HookOutputElement
  | CompactSummaryElement
  | CompactBoundaryElement
  | OtherElement;

/** A transcript line beside the conversation: what an event reports
 *  (`eventNotices`), what a `system` entry records (`entryNotices`), or a
 *  change `TranscriptElements` notices between entries. Policy key `{ kind: "notice", notice }`. */
export type NoticeElement =
  | CompactingNoticeElement
  | PermissionRequestedNoticeElement
  | PermissionResolvedNoticeElement
  | TrackerAnomalyNoticeElement
  | TurnFailedNoticeElement
  | ConversationResetNoticeElement
  | NotificationNoticeElement
  | InformationalNoticeElement
  | ModelRefusalNoticeElement
  | ModelChangedNoticeElement
  | PermissionModeChangedNoticeElement;

/** Every notice name, as `--show notice:<name>` takes them. */
export const NOTICE_NAMES = [
  "compacting",
  "permissionRequested",
  "permissionResolved",
  "trackerAnomaly",
  "turnFailed",
  "conversationReset",
  "notification",
  "informational",
  "modelRefusal",
  "modelChanged",
  "permissionModeChanged",
] as const satisfies readonly NoticeElement["notice"][];
// Fails to compile when NOTICE_NAMES misses a name.
const everyNoticeNameListed: NoticeElement["notice"] extends (typeof NOTICE_NAMES)[number]
  ? true
  : never = true;
void everyNoticeNameListed;

export interface CompactingNoticeElement {
  readonly kind: "notice";
  readonly notice: "compacting";
}

/** An ask is open. `format transcript` holds a tool until it settles, so
 *  without this line a reader could not tell the agent waits on them. */
export interface PermissionRequestedNoticeElement {
  readonly kind: "notice";
  readonly notice: "permissionRequested";
  readonly request: PermissionRequest;
}

export interface PermissionResolvedNoticeElement {
  readonly kind: "notice";
  readonly notice: "permissionResolved";
  readonly toolUseId: string;
  readonly toolName: string;
  readonly resolution: PermissionResolution;
}

export interface TrackerAnomalyNoticeElement {
  readonly kind: "notice";
  readonly notice: "trackerAnomaly";
  readonly anomaly: TrackerAnomaly;
  readonly bundlePath: string;
}

/** An SDK `result` of an error subtype: the turn stopped early (turn
 *  or budget limit, an error during execution). No entry records it. */
export interface TurnFailedNoticeElement {
  readonly kind: "notice";
  readonly notice: "turnFailed";
  readonly subtype: string;
}

export interface ConversationResetNoticeElement {
  readonly kind: "notice";
  readonly notice: "conversationReset";
}

/** A `system` frame of subtype `notification`. */
export interface NotificationNoticeElement {
  readonly kind: "notice";
  readonly notice: "notification";
  readonly text: string;
}

/** A `system` frame or entry of subtype `informational`, of a level
 *  other than info. */
export interface InformationalNoticeElement {
  readonly kind: "notice";
  readonly notice: "informational";
  readonly content: string;
}

/** A `system` frame or entry of subtype `model_refusal_fallback` or
 *  `model_refusal_no_fallback`. */
export interface ModelRefusalNoticeElement {
  readonly kind: "notice";
  readonly notice: "modelRefusal";
  readonly content: string;
  readonly category: string | undefined;
  readonly explanation: string | undefined;
  /** Undefined when the CLI falls back to no model. */
  readonly fallbackModel: string | undefined;
}

export interface ModelChangedNoticeElement {
  readonly kind: "notice";
  readonly notice: "modelChanged";
  readonly from: string;
  readonly to: string;
}

export interface PermissionModeChangedNoticeElement {
  readonly kind: "notice";
  readonly notice: "permissionModeChanged";
  readonly from: string;
  readonly to: string;
}

/** Facts of the API message an element came from, the same on each of
 *  its elements (the CLI files one content block per entry, each with
 *  the message's full usage and final stop_reason:
 *  tests/sdk/api-message-facts.test.ts). */
export interface ApiMessageFacts {
  readonly id: string;
  readonly usage: ReadonlyDeep<BetaUsage>;
  /** Raw; null on live frames and on interrupted messages (written
   *  with partial usage). */
  readonly stopReason: string | null;
}

/** What one assistant message builds into (`assistantElements`). */
export type AssistantElement =
  ThinkingElement | AssistantTextElement | ToolElement;

export function isAssistantElement(
  element: Element,
): element is AssistantElement {
  switch (element.kind) {
    case "thinking":
    case "assistantText":
    case "tool":
      return true;
    case "toolResult":
    case "hookOutput":
    case "userTurnPart":
    case "interruptMarker":
    case "attachment":
    case "compactBoundary":
    case "compactSummary":
    case "other":
    case "control":
    case "notice":
      return false;
  }
}

export interface ThinkingElement {
  readonly kind: "thinking";
  /** Of a thought block, empty or whitespace-only: redacted, no text to
   *  show (a thinking block with only a signature, or a
   *  `redacted_thinking` block). Of a block still thinking: none yet. */
  readonly text: string;
  readonly thinkingTime: ThinkingTime;
  readonly apiMessageFacts: ApiMessageFacts;
}

/** Still going (a stream's block); done, showing its message's thinking
 *  amounts (the tokens from `apiMessageFacts.usage`, each entry carrying
 *  its message's full usage: tests/sdk/api-message-facts.test.ts); or
 *  done, its message's amounts showing on an earlier shown block
 *  (`markContinuedThinking`). */
export type ThinkingTime =
  | { readonly kind: "still-thinking" }
  | {
      readonly kind: "thought";
      /** The block's own duration when known: its entry's timestamp minus
       *  the previous record's (each entry is written as its block ends). */
      readonly seconds: number | undefined;
    }
  | { readonly kind: "thought-continued" };

export interface AssistantTextElement {
  readonly kind: "assistantText";
  readonly text: string;
  readonly apiMessageFacts: ApiMessageFacts;
}

/** A call with what it absorbed: its result (absent while pending, or
 *  when shown apart from it) and its hooks' contexts. */
export interface ToolElement {
  readonly kind: "tool";
  readonly toolCallId: string;
  /** The message that made the call; undefined when the builder never saw
   *  it (the stream never showed the call, or `format messages` prints a
   *  result apart from its call). */
  readonly apiMessageFacts: ApiMessageFacts | undefined;
  /** UNKNOWN_TOOL_CALL when the stream never showed the call. */
  readonly call: ToolCall;
  /** The agent's cwd at the call (paths abbreviate against it). */
  readonly cwd: string | undefined;
  readonly result?: ToolResult;
  /** Every hook output naming this call, in input order. */
  readonly hookOutputs: readonly HookOutput[];
}

/** A result shown apart from its call (the tree, `format events`). */
export interface ToolResultElement {
  readonly kind: "toolResult";
  readonly call: ToolCall;
  readonly cwd: string | undefined;
  /** Carries the call id (`result.toolUseId`). */
  readonly result: ToolResult;
}

export interface UserTurnPartElement {
  readonly kind: "userTurnPart";
  readonly part: UserTurnPart;
  readonly textKind: UserTextKind;
}

/** The CLI's interrupted-request marker: a user message
 *  `interruptMarkerText` recognises. */
export interface InterruptMarkerElement {
  readonly kind: "interruptMarker";
  /** The marker's text: the CLI writes more than one. */
  readonly text: string;
}

export interface AttachmentElement {
  readonly kind: "attachment";
  readonly type: string;
  readonly payload: unknown;
  readonly wireTexts: readonly string[] | undefined;
  /** Why a `hook_*` attachment of an observed type isn't a hook output;
   *  undefined for any other attachment. */
  readonly malformedHookOutput: MalformedHookOutput | undefined;
}

/** A well-formed `hook_*` attachment (hookOutput); a malformed one is an
 *  `AttachmentElement`. */
export interface HookOutputElement {
  readonly kind: "hookOutput";
  readonly hookOutput: HookOutput;
  /** The call `hookOutput.toolUseId` names; undefined when it names none
   *  the input showed (a non-tool event's ids never name a call). */
  readonly call: ToolCall | undefined;
  /** What the agent was sent; undefined when the CLI sends nothing (a
   *  tool event's stdout). */
  readonly wireTexts: readonly string[] | undefined;
}

export interface CompactSummaryElement {
  readonly kind: "compactSummary";
  readonly text: string;
}

/** Renders as `context compacted (a → b tokens, auto)`. */
export interface CompactBoundaryElement extends CompactionMetadata {
  readonly kind: "compactBoundary";
}

/** A session control `format messages` prints (a model or
 *  permission-mode change, queued input; not compaction). */
export interface ControlElement {
  readonly kind: "control";
  readonly control: Exclude<MessageControl, { kind: "compaction" }>;
}

export interface OtherElement {
  readonly kind: "other";
  readonly summary: string;
}
