import type { NodeId } from "../../core/ids.ts";
import type { Component } from "@earendil-works/pi-tui";
import type { ToolExecutionComponent } from "../components/tool-execution.ts";
import { coalescedRunsComponent } from "./coalesced-runs.ts";
import { isOpenStream, type TranscriptItem } from "./transcript-item.ts";

export type ItemPart = "resolved" | "pending";

/** Marks as continued every thinking block in `items` (one transcript's
 *  list, in order) that follows a shown thinking block of the same API
 *  response. Why: src/view/element-view/continued-thinking.ts. */
function markContinuedThinkingItems(items: readonly TranscriptItem[]): void {
  let lastThoughtMessageId: string | undefined;
  for (const item of items) {
    if (item.kind === "assistant") {
      lastThoughtMessageId =
        item.component.markContinuedThinking(lastThoughtMessageId);
    }
  }
}

/**
 * Every item of the transcript, top-level or nested under its subagent
 * tool, and the tools by id; it alone knows where an item lives.
 *
 * Top-level items are in order: the resolved part, then the pending part
 * (docs/specs/query-pending-list/phase-1.5-render-at-resolution.md). A
 * query message renders into the pending part; an entry, which the caller
 * delivers only once the merge resolved its uuid, into the resolved part.
 * `resolveThrough(nodeId)` moves the pending prefix through the items keyed
 * `nodeId` — items of one `append` call share its node id and are contiguous —
 * and the unkeyed items after them (banners: query-side notices that
 * resolve as soon as nothing unresolved precedes them; they join the
 * resolved part directly when the pending part is empty), stopping at the
 * next keyed item or open stream. A stream's item is never keyed (the
 * `message_start` names only the API `message.id`, shared by every block of
 * the response) and stays pending, blocking the move, until `message_stop`
 * removes it; a file-only entry resolving while it streams lands above it,
 * in file order. The pending part is therefore empty or starts with a keyed
 * item or an open stream's item.
 */
export class TranscriptItems {
  private readonly resolvedItems: TranscriptItem[] = [];
  private readonly pendingItems: TranscriptItem[] = [];
  /** Each subagent tool's nested items, in order: its subagent
   *  transcript's one part. */
  private readonly nestedItemsByToolUseId = new Map<string, TranscriptItem[]>();
  private readonly toolsById = new Map<string, ToolExecutionComponent>();
  private readonly hint: () => string | undefined;
  private readonly pendingBoundary: Component | undefined;

  /** `hint`: a coalesced run's expand hint, top-level and nested alike.
   *  `pendingBoundary`: drawn between the parts when given, even with
   *  nothing pending ("all resolved" is itself information). */
  constructor(
    hint: () => string | undefined,
    pendingBoundary: Component | undefined,
  ) {
    this.hint = hint;
    this.pendingBoundary = pendingBoundary;
  }

  get resolved(): readonly TranscriptItem[] {
    return this.resolvedItems;
  }

  get pending(): readonly TranscriptItem[] {
    return this.pendingItems;
  }

  /** The top-level items in order. */
  topLevelItems(): readonly TranscriptItem[] {
    return [...this.resolvedItems, ...this.pendingItems];
  }

  /** Every item, top-level and nested under subagent tools. */
  allItems(): readonly TranscriptItem[] {
    return [
      ...this.topLevelItems(),
      ...[...this.nestedItemsByToolUseId.values()].flat(),
    ];
  }

  /** Among the tool `parentToolUseId`'s nested items when it names a
   *  known tool (the first gives the tool its subagent transcript), else
   *  top-level: a keyed item into `part` (the only case `part` decides),
   *  an open stream's item into
   *  pending, any other unkeyed item behind the pending items if there are
   *  any, else into resolved. Ahead of `before` when `before` is in the
   *  same list, else at its end. A tool item becomes findable through
   *  `tool`. */
  insert(
    item: TranscriptItem,
    parentToolUseId: string | null,
    part: ItemPart,
    before?: TranscriptItem,
  ): void {
    if (item.kind === "tool") {
      this.toolsById.set(item.component.toolCallId, item.component);
    }
    const partItems =
      parentToolUseId !== null && this.toolsById.has(parentToolUseId)
        ? this.nestedPartItems(parentToolUseId)
        : this.topLevelPartItems(item, part);
    const index = before === undefined ? -1 : partItems.indexOf(before);
    if (index === -1) {
      partItems.push(item);
    } else {
      partItems.splice(index, 0, item);
    }
  }

  /** Remove `item` out of wherever it is (no-op if absent); a removed pending
   *  head lets the unkeyed items behind it resolve. */
  remove(item: TranscriptItem): void {
    const pendingIndex = this.pendingItems.indexOf(item);
    if (pendingIndex !== -1) {
      this.pendingItems.splice(pendingIndex, 1);
      if (pendingIndex === 0) {
        this.resolvePrefix(0);
      }
      return;
    }
    for (const items of [
      this.resolvedItems,
      ...this.nestedItemsByToolUseId.values(),
    ]) {
      const index = items.indexOf(item);
      if (index !== -1) {
        items.splice(index, 1);
        return;
      }
    }
  }

  /** The pending prefix through the last item keyed `nodeId`, plus the
   *  unkeyed items after it up to the next keyed item or open stream,
   *  joins resolved. No-op when no pending item is keyed `nodeId`. */
  resolveThrough(nodeId: NodeId): void {
    const last = this.pendingItems.findLastIndex(
      (item) => item.nodeId === nodeId,
    );
    if (last !== -1) {
      this.resolvePrefix(last + 1);
    }
  }

  tool(toolUseId: string): ToolExecutionComponent | undefined {
    return this.toolsById.get(toolUseId);
  }

  /** Every tool component, top-level and nested. */
  tools(): Iterable<ToolExecutionComponent> {
    return this.toolsById.values();
  }

  /** The parts and the boundary as one component, and each subagent
   *  transcript anew: grouping runs walks every item, so the caller asks
   *  once per change, never per render (coalescedRunsComponent). */
  component(): Component {
    markContinuedThinkingItems([...this.resolvedItems, ...this.pendingItems]);
    for (const [toolUseId, nestedItems] of this.nestedItemsByToolUseId) {
      markContinuedThinkingItems(nestedItems);
      this.toolsById
        .get(toolUseId)
        ?.setSubagentTranscript(
          coalescedRunsComponent([nestedItems], this.hint),
        );
    }
    const boundaryPart: readonly TranscriptItem[] =
      this.pendingBoundary === undefined
        ? []
        : [
            {
              kind: "plain",
              nodeId: undefined,
              component: this.pendingBoundary,
            },
          ];
    return coalescedRunsComponent(
      [this.resolvedItems, boundaryPart, this.pendingItems],
      this.hint,
    );
  }

  clear(): void {
    this.resolvedItems.length = 0;
    this.pendingItems.length = 0;
    this.nestedItemsByToolUseId.clear();
    this.toolsById.clear();
  }

  /** The top-level part's items `item` goes into. */
  private topLevelPartItems(
    item: TranscriptItem,
    part: ItemPart,
  ): TranscriptItem[] {
    if (item.nodeId !== undefined) {
      return part === "resolved" ? this.resolvedItems : this.pendingItems;
    }
    return this.pendingItems.length > 0 || isOpenStream(item)
      ? this.pendingItems
      : this.resolvedItems;
  }

  /** The tool's nested part's items, created on first use. */
  private nestedPartItems(toolUseId: string): TranscriptItem[] {
    let nestedItems = this.nestedItemsByToolUseId.get(toolUseId);
    if (nestedItems === undefined) {
      nestedItems = [];
      this.nestedItemsByToolUseId.set(toolUseId, nestedItems);
    }
    return nestedItems;
  }

  /** The pending items before `end`, plus the unkeyed ones after them up
   *  to the next keyed item or open stream, join the resolved part. */
  private resolvePrefix(end: number): void {
    while (
      end < this.pendingItems.length &&
      this.pendingItems[end]!.nodeId === undefined &&
      !isOpenStream(this.pendingItems[end]!)
    ) {
      end += 1;
    }
    this.resolvedItems.push(...this.pendingItems.splice(0, end));
  }
}
