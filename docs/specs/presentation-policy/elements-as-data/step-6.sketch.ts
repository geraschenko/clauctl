// Usage sketch for step 6 (elements-as-data.md, IMPLEMENTATION IDEAS,
// "Step 6 derisk"): the call sites first, the types beside them. Not
// compiled. Sections: 1 the resolution buffer, 2 elements, 3 the
// transcript formatter, 4 the commands.
//
// Terms (used throughout; this list is their definition):
//   resolved node — a position of a session's transcript, final: an
//     entry of the history, or a merge node the fold resolved with the
//     events observed under it. The merge (stream-merge.ts) holds ids
//     and the streams they were seen on, never payloads; that is why the
//     buffer exists beside it.
//   twins — the events observed under one node on the two streams (a
//     query frame and the `sessionEntry` the CLI filed for it). Both
//     reach the consumer; the transcript renders the entry.
//   history — the attach-time `get-entries {payload: "full"}` response:
//     the tracked file's prefix at the response's cut.
//
// What the resolution code does for its users (the TUI, the transcript
// formatter): they bring the seed state, the history and then every
// subscription event with the state it folded to, and are called back
// with each resolved node, per session, in transcript order: the
// history's entries from the constructor, then each step's nodes. Events
// that arrive while the history is in flight wait in `HeldLiveEvents`,
// which the TUI already has (src/tui/interactive-mode/held-live-events.ts);
// it moves to core for `tail`.
//
// Settled in review (2026-11-30): `ResolvedNode`'s variants are the two
// phases, `history` and `subscription`, keeping query twins; the state
// travels in the subscription variant (history entries never need one);
// the constructor takes the callback, so the history comes first; the
// TUI keeps its prompt-text map and reads `pendingEvents` (it renders a
// query frame when it arrives and swaps in the entry at resolution, so a
// rebuild redraws the unresolved tail; the transcript formatter never
// calls it); model and permission-mode changes are notices the formatter
// builds on change; `tailType` returns the type or a usage error.
//
// Not a friction, a note: the TUI's transcript is pi's component tree,
// mutated in place (src/tui mirrors pi), so its handling of a resolved
// node is an effect at that edge. Moving it to the component pattern is
// separate work.

import type { UUID } from "node:crypto";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import type {
  AgentEvent,
  AgentState,
  PermissionRequest,
  PermissionResolution,
  TrackerAnomaly,
} from "../../../../src/core/protocol/index.ts";
import type { SessionEntry } from "../../../../src/core/session/file.ts";
import type { ToolCall } from "../../../../src/core/session/track-tool-calls.ts";
import type { OnInvalid } from "../../../../src/core/tree/loader.ts";
import type {
  ToolElement,
  ThinkingElement,
  AssistantTextElement,
  ToolResultElement,
  UserTurnPartElement,
  InterruptMarkerElement,
  AttachmentElement,
  HookOutputElement,
  CompactSummaryElement,
  CompactBoundaryElement,
  OtherElement,
} from "../../../../src/view/element/index.ts";

// ── 1. The resolution buffer (src/core/resolution-buffer/, new) ────────

export interface SessionHistory {
  readonly entries: readonly SessionEntry[];
  /** Subscription events the entries already reflect. */
  readonly eventsBefore: number;
  /** The state those events folded to: the state the daemon answered
   *  against. */
  readonly stateAtCut: AgentState;
}

/** No history (a failed fetch; events JSONL, which carries none). */
declare function emptyHistory(seed: AgentState): SessionHistory;

/** What renders one resolved position of a session. The variants are
 *  the two phases: the history, whose entries resolve by file position,
 *  and the subscription, whose nodes the merge resolves. */
export type ResolvedNode = HistoryResolvedNode | SubscriptionResolvedNode;

/** An entry of the history or of a replayed file. It has no
 *  `sessionEntry` event: that event's `leaf`, `lastAssistant` and
 *  `expectsSdkMessage` are daemon-computed. */
export interface HistoryResolvedNode {
  readonly kind: "history";
  readonly entry: SessionEntry;
}

/** A node the merge resolved, with every event observed under it, an
 *  event belonging to its first merge node (`eventNodes(event)[0]`;
 *  step-6a.md, Record): at most one per
 *  stream, so twins arrive together (a `sessionEntry` beside its query
 *  frame). Empty for a node pending in the seed: the merge keeps ids,
 *  not payloads, so frames observed before the attach are lost. */
export interface SubscriptionResolvedNode {
  readonly kind: "subscription";
  readonly id: UUID;
  readonly events: readonly AgentEvent[];
  /** The state of the step that resolved it. */
  readonly state: AgentState;
}

export type OnResolvedNode = (
  sessionId: UUID,
  resolvedNode: ResolvedNode,
) => void;

/** A subscribed agent's sessions in transcript order. The constructor
 *  reports the history's entries; each `observe` reports the nodes its
 *  step resolved, so nothing live can precede the history. One merge
 *  per session inside. */
export declare class ResolutionBuffer {
  constructor(
    seed: AgentState,
    history: SessionHistory,
    onResolvedNode: OnResolvedNode,
    onInvalid: OnInvalid,
  );
  /** Every subscription event in socket order, from the first (the
   *  history's first `eventsBefore` included: they retire nodes recorded
   *  before the cut). */
  observe(event: AgentEvent, state: AgentState): void;
  /** The session's observed, unresolved events in arrival order. */
  pendingEvents(sessionId: UUID): readonly AgentEvent[];
}

// The TUI (interactive-mode.ts `reloadHistory`): `SessionModels` and
// `SessionModel` shrink to the trees (`SessionTrees`). The TUI
// renders a query event when it arrives and swaps in the entry when its
// node resolves (`transcript.resolve`); a resolved `contextChanged`
// rebuilds.
declare const seed: AgentState;
declare const history: SessionHistory;
declare const heldLiveEvents: readonly (readonly [AgentEvent, AgentState])[];
declare const sessionTrees: {
  apply(sessionId: UUID, resolvedNode: ResolvedNode): void;
};
declare const transcript: {
  resolve(resolvedNode: ResolvedNode): void;
  rebuild(): void;
};
{
  const resolutionBuffer = new ResolutionBuffer(
    seed,
    history,
    (sessionId, resolvedNode) => {
      sessionTrees.apply(sessionId, resolvedNode); // a file switch resets them
      // The history is the tracked file's; shown when it is the query
      // session's at the cut (it differs only mid-rollover).
      const querySessionId =
        resolvedNode.kind === "history"
          ? history.stateAtCut.querySessionId
          : resolvedNode.state.querySessionId;
      if (sessionId !== querySessionId) return;
      if (
        resolvedNode.kind === "subscription" &&
        resolvedNode.events.some((event) => event.kind === "contextChanged")
      ) {
        transcript.rebuild();
      } else {
        transcript.resolve(resolvedNode);
      }
    },
    () => {},
  );
  for (const [event, state] of heldLiveEvents) {
    resolutionBuffer.observe(event, state);
  }
}

// ── 2. Elements (src/view/element/) ────────────────────────────────────

/** What an entry builds. The tree and entry rows take only these. */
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

/** `ControlElement` and `MessageControl` go. */
export type Element = EntryElement | NoticeElement;

/** A transcript line no entry's content gives: the TUI's banners today,
 *  and the transcript formatter's model and permission-mode changes.
 *  Policy key `{ kind: "notice", notice }`. */
export type NoticeElement =
  | CompactingNoticeElement
  | PermissionResolvedNoticeElement
  | TrackerAnomalyNoticeElement
  | TurnFailedNoticeElement
  | PermissionRequestedNoticeElement
  | ConversationResetNoticeElement
  | ModelChangedNoticeElement
  | PermissionModeChangedNoticeElement;
// The system banners (system-banner.ts) join as variants, one each.

export interface CompactingNoticeElement {
  readonly kind: "notice";
  readonly notice: "compacting";
}
export interface PermissionResolvedNoticeElement {
  readonly kind: "notice";
  readonly notice: "permissionResolved";
  readonly toolUseId: string;
  readonly resolution: PermissionResolution;
  /** The asked call, when the transcript still names it. */
  readonly call: ToolCall | undefined;
}
export interface TrackerAnomalyNoticeElement {
  readonly kind: "notice";
  readonly notice: "trackerAnomaly";
  readonly anomaly: TrackerAnomaly;
  readonly bundlePath: string;
}
export interface TurnFailedNoticeElement {
  readonly kind: "notice";
  readonly notice: "turnFailed";
  readonly subtype: string;
}
/** An ask is open: a tool held until it settles would otherwise hide
 *  that the agent waits on the user. */
export interface PermissionRequestedNoticeElement {
  readonly kind: "notice";
  readonly notice: "permissionRequested";
  readonly request: PermissionRequest;
}
export interface ConversationResetNoticeElement {
  readonly kind: "notice";
  readonly notice: "conversationReset";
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

/** The entry among a subscription node's events (the `sessionEntry`
 *  twin): what renders it, when there is one. Shared by the TUI and the
 *  transcript formatter (src/core/resolution-buffer/). */
export declare function subscriptionEntry(
  resolvedNode: SubscriptionResolvedNode,
): SessionEntry | undefined;

/** Whether a resolved node belongs to the query session: a history
 *  entry's by the state at the cut, a subscription node's by its own. */
export declare function isQuerySessionNode(
  sessionId: UUID,
  resolvedNode: ResolvedNode,
  stateAtCut: AgentState,
): boolean;

/** One event's notices: none for bookkeeping (stream events, init,
 *  controls, queue events, shutdown) and subagent activity
 *  (`parent_tool_use_id` set). The TUI draws them when the event
 *  arrives. */
export declare function eventElements(
  event: AgentEvent,
  callOf: (toolCallId: string) => ToolCall | undefined,
): readonly NoticeElement[];
/** The notices of a node no entry records: `eventElements` of each of
 *  its events. */
export declare function subscriptionNodeElements(
  resolvedNode: SubscriptionResolvedNode,
  callOf: (toolCallId: string) => ToolCall | undefined,
): readonly NoticeElement[];
/** The SDK-frame part of `subscriptionNodeElements`. */
export declare function sdkMessageElements(
  message: SDKMessage,
): readonly NoticeElement[];

// Existing, narrowed to `EntryElement`:
declare function entryElements(
  entry: SessionEntry,
  thinkingSeconds: number | undefined,
  callOf: (toolCallId: string) => ToolCall | undefined,
): readonly EntryElement[];
declare function entryThinkingSeconds(
  entry: SessionEntry,
  timestampMsOf: (uuid: string) => number | undefined,
): number | undefined;

// ── 3. Transcript elements (src/view/) and the formatter ───────────────

/** A session's transcript as elements: each resolved node's, in order,
 *  with a notice where the model or permission mode changes. The one
 *  stage the TUI's resolved part and `format transcript` share; each
 *  places the elements its own way (the TUI mutates in place, text is
 *  append-only). The TUI makes a fresh one per rebuild and pushes its
 *  display path as history nodes. */
export declare class TranscriptElements {
  push(resolvedNode: ResolvedNode): readonly Element[];
}

// src/format/transcript.ts

/** `format transcript`: a plain-text TUI transcript over one session's
 *  resolved nodes. Each `push` returns the text it appends (blank-line
 *  spacing included); `end` prints held tools as pending and the cursor
 *  line. Streamed output is byte-equal to the whole. Replaces
 *  `MessageFormatter`. */
export declare class TranscriptFormatter {
  constructor(options: TranscriptFormatOptions);
  push(resolvedNode: ResolvedNode): string;
  end(): string;
}
interface TranscriptFormatOptions {
  readonly presentationPolicy: unknown;
  readonly width: number;
}

// Inside `TranscriptElements`, per resolved node (one pass). The model
// and permission mode are its state: shown when they change. The model is
// each assistant entry's `message.model`; the permission mode is the
// `permissionMode` field of each prompt's `user` entry, which has a
// uuid, so history and display paths carry it (session 01f093c3, native
// CLI, sonnet → opus; pinned by a new SDK test). The uuid-less
// `permission-mode` entry is not read.
declare function entryModel(entry: SessionEntry): string | undefined;
declare function entryPermissionMode(entry: SessionEntry): string | undefined;
declare const transcriptRenderState: {
  lastModel: string | undefined;
  lastPermissionMode: string | undefined;
  timestampMsByUuid: Map<string, number>;
  calls: Map<string, ToolCall>;
};
function resolvedNodeElements(resolvedNode: ResolvedNode): readonly Element[] {
  switch (resolvedNode.kind) {
    case "history":
      return entryNodeElements(resolvedNode.entry);
    case "subscription": {
      const entry = subscriptionEntry(resolvedNode);
      return entry === undefined
        ? subscriptionNodeElements(resolvedNode, callOf)
        : entryNodeElements(entry);
    }
  }
}
declare function callOf(toolCallId: string): ToolCall | undefined; // transcriptRenderState.calls

/** An entry's elements, preceded by a notice for each change of model or
 *  permission mode it shows. */
function entryNodeElements(entry: SessionEntry): readonly Element[] {
  const notices: NoticeElement[] = [];
  const model = entryModel(entry);
  const { lastModel, lastPermissionMode } = transcriptRenderState;
  if (model !== undefined && lastModel !== undefined && model !== lastModel) {
    notices.push({
      kind: "notice",
      notice: "modelChanged",
      from: lastModel,
      to: model,
    });
  }
  const permissionMode = entryPermissionMode(entry);
  if (
    permissionMode !== undefined &&
    lastPermissionMode !== undefined &&
    permissionMode !== lastPermissionMode
  ) {
    notices.push({
      kind: "notice",
      notice: "permissionModeChanged",
      from: lastPermissionMode,
      to: permissionMode,
    });
  }
  return [
    ...notices,
    ...entryElements(
      entry,
      entryThinkingSeconds(entry, (uuid) =>
        transcriptRenderState.timestampMsByUuid.get(uuid),
      ),
      callOf,
    ),
  ];
}

/** A tool held until it settles, at any level: its result and attached
 *  hook outputs join it as data. Replaces `PendingCallSlot`. */
export interface UnsettledToolSlot {
  readonly kind: "unsettledTool";
  readonly element: ToolElement;
  /** Its message's block. */
  readonly blockId: number;
}

/** Whether `element` closes the open batch: anything but a result or a
 *  hook output naming one of the batch's unsettled tools. A closing
 *  element settles every tool of the batch whose result is in; a tool
 *  still without its result stays held. */
export declare function closesBatch(
  element: Element,
  unsettledToolCallIds: ReadonlySet<string>,
): boolean;

// ── 4. The commands ────────────────────────────────────────────────────

declare const options: TranscriptFormatOptions;
declare function write(text: string): void;

// commands/format.ts, `format transcript` over entries JSONL: each entry
// resolves at once, in file order.
declare const entries: SessionEntry[];
{
  const formatter = new TranscriptFormatter(options);
  for (const entry of entries) {
    write(formatter.push({ kind: "history", entry }));
  }
  write(formatter.end());
}

// commands/format.ts, `format transcript` over events JSONL (`tail --type
// events --json`: the seed, then events): the same fold and buffer as
// `tail`, so the output matches live `tail` from the attach on.
declare const events: AgentEvent[];
declare function nextAgentState(
  state: AgentState,
  event: AgentEvent,
): AgentState;
{
  const formatter = new TranscriptFormatter(options);
  const resolutionBuffer = new ResolutionBuffer(
    seed,
    emptyHistory(seed),
    (sessionId, resolvedNode) => {
      if (
        isQuerySessionNode(
          sessionId,
          resolvedNode,
          emptyHistory(seed).stateAtCut,
        )
      ) {
        write(formatter.push(resolvedNode));
      }
    },
    () => {},
  );
  let state = seed;
  for (const event of events) {
    state = nextAgentState(state, event);
    resolutionBuffer.observe(event, state);
  }
  write(formatter.end());
}

// commands/tail.ts, the subscription's transcript: as the TUI, the query
// session's nodes only, entry uuids deduplicated across a rollover as
// today.
export interface SubscriptionWithHistory {
  readonly seed: AgentState;
  readonly history: SessionHistory;
  /** Held while the history was in flight, then the rest as they come. */
  readonly events: AsyncIterable<readonly [AgentEvent, AgentState]>;
}
declare function subscribeWithHistory(): Promise<SubscriptionWithHistory>;
async function tailTranscript(): Promise<void> {
  const formatter = new TranscriptFormatter(options);
  const {
    seed: subscriptionSeed,
    history: subscriptionHistory,
    events: subscriptionEvents,
  } = await subscribeWithHistory();
  const resolutionBuffer = new ResolutionBuffer(
    subscriptionSeed,
    subscriptionHistory,
    (sessionId, resolvedNode) => {
      if (
        isQuerySessionNode(
          sessionId,
          resolvedNode,
          subscriptionHistory.stateAtCut,
        )
      ) {
        write(formatter.push(resolvedNode));
      }
    },
    () => {},
  );
  for await (const [event, state] of subscriptionEvents) {
    resolutionBuffer.observe(event, state);
  }
  write(formatter.end()); // after settlement, `--timeout` or the socket's close
}

// `--type` under `--json` (tail.ts, prompt.ts): `messages` is renamed
// `transcript`; `--json` defaults it to `entries`.
type TailType = "transcript" | "entries" | "events";
export declare function tailType(
  typeFlag: TailType | undefined,
  json: boolean,
): TailType | { readonly kind: "usageError"; readonly message: string };
