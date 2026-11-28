import {
  type ResolvedNode,
  resolvedNodeEntry,
  resolvedNodeEvents,
} from "../../core/resolution-buffer/index.ts";
import { isRecord } from "../../core/generated/util.ts";
import type { SessionEntry } from "../../core/session/file.ts";
import {
  entryThinkingSeconds,
  trackTimestamps,
} from "../../core/session/record-time.ts";
import {
  type ToolCall,
  trackToolCalls,
} from "../../core/session/track-tool-calls.ts";
import type { EntryElement, NoticeElement } from "./element.ts";
import { entryElements } from "./element-builders.ts";
import { entryNotices, eventNotices } from "./notice-builders.ts";

/** One resolved node's elements. The notices come before the entry's
 *  elements in the transcript. */
export interface NodeElements {
  /** A node with an entry: the model and permission-mode changes the
   *  entry shows, then the notices it records (`entryNotices`). Any other
   *  node: its events' notices. */
  readonly notices: readonly NoticeElement[];
  /** Empty for a node without an entry. */
  readonly entryElements: readonly EntryElement[];
}

/** A session's transcript as elements: each resolved node's, in order,
 *  with a notice where the model or permission mode changes. The one
 *  stage the TUI's resolved part and `format transcript` share; each
 *  places the elements its own way. A node with an entry gives the
 *  entry's elements (the twins rule), any other its events' notices. */
export class TranscriptElements {
  private lastModel: string | undefined;
  private lastPermissionMode: string | undefined;
  /** Every pushed entry's timestamp: thinking counts from the parent
   *  entry's. */
  private readonly timestampMsByUuid = new Map<string, number>();
  private readonly toolCalls = new Map<string, ToolCall>();
  private readonly frameCallOf: (toolCallId: string) => ToolCall | undefined;

  /** `frameCallOf` names a call no pushed entry made yet: one the sink
   *  drew from a query frame (the TUI). */
  constructor(frameCallOf: (toolCallId: string) => ToolCall | undefined) {
    this.frameCallOf = frameCallOf;
  }

  /** The call a pushed entry made, else `frameCallOf`'s, so a later
   *  result or hook output names it. */
  private readonly callOf = (toolCallId: string): ToolCall | undefined =>
    this.toolCalls.get(toolCallId) ?? this.frameCallOf(toolCallId);

  push(resolvedNode: ResolvedNode): NodeElements {
    const entry = resolvedNodeEntry(resolvedNode);
    return entry === undefined
      ? {
          notices: resolvedNodeEvents(resolvedNode).flatMap(eventNotices),
          entryElements: [],
        }
      : this.pushEntry(entry);
  }

  /** `push` for a resolved node's entry: the entry's elements, a notice
   *  for each change of model or permission mode it shows, and the notices
   *  it records. */
  pushEntry(entry: SessionEntry): NodeElements {
    trackTimestamps(entry, this.timestampMsByUuid);
    trackToolCalls(entry, this.toolCalls);
    const notices: NoticeElement[] = [];
    const model = entryModel(entry);
    if (model !== undefined) {
      if (this.lastModel !== undefined && model !== this.lastModel) {
        notices.push({
          kind: "notice",
          notice: "modelChanged",
          from: this.lastModel,
          to: model,
        });
      }
      this.lastModel = model;
    }
    const permissionMode = entryPermissionMode(entry);
    if (permissionMode !== undefined) {
      if (
        this.lastPermissionMode !== undefined &&
        permissionMode !== this.lastPermissionMode
      ) {
        notices.push({
          kind: "notice",
          notice: "permissionModeChanged",
          from: this.lastPermissionMode,
          to: permissionMode,
        });
      }
      this.lastPermissionMode = permissionMode;
    }
    notices.push(...entryNotices(entry));
    return {
      notices,
      entryElements: entryElements(
        entry,
        entryThinkingSeconds(entry, (uuid) => this.timestampMsByUuid.get(uuid)),
        this.callOf,
      ),
    };
  }
}

/** The CLI's placeholder model on entries no model produced (an API
 *  error, an interrupt). */
const SYNTHETIC_MODEL = "<synthetic>";

/** The model that produced an assistant entry: its `message.model`
 *  (tests/sdk/transcript-controls.test.ts). Sidechain entries are a
 *  subagent's, whose model is its own. */
function entryModel(entry: SessionEntry): string | undefined {
  if (
    entry.type !== "assistant" ||
    entry.isSidechain === true ||
    !isRecord(entry.message)
  ) {
    return undefined;
  }
  const { model } = entry.message;
  return typeof model === "string" && model !== SYNTHETIC_MODEL
    ? model
    : undefined;
}

/** The permission mode in force when a prompt was sent: the
 *  `permissionMode` field of its `user` entry
 *  (tests/sdk/transcript-controls.test.ts). */
function entryPermissionMode(entry: SessionEntry): string | undefined {
  return entry.type === "user" && typeof entry.permissionMode === "string"
    ? entry.permissionMode
    : undefined;
}
