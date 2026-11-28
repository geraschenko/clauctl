/**
 * The TUI's local copy of each session's resolved entries
 * (docs/specs/session-tracker.md, Data flow 6): every entry a resolved
 * node carried, and the full/context/display trees extended from them —
 * the same function of the entry stream the daemon computes — so `/tree`
 * and transcript rebuilds read local state and never refetch. Fed by the
 * `ResolutionBuffer`'s callback, so the trees hold resolved entries only.
 */

import type { EntryId, SessionId } from "../../core/ids.ts";
import {
  type ResolvedNode,
  resolvedNodeEntry,
} from "../../core/resolution-buffer/index.ts";
import type { SessionEntry } from "../../core/session/file.ts";
import {
  type ToolCall,
  trackToolCalls,
} from "../../core/session/track-tool-calls.ts";
import { SessionTreeBuilder } from "../../core/tree/build-tree.ts";
import {
  type ContextTree,
  ContextTreeBuilder,
} from "../../core/tree/context-tree.ts";
import {
  type DisplayTree,
  DisplayTreeBuilder,
} from "../../core/tree/display-tree.ts";
import type { OnInvalid } from "../../core/tree/build-tree.ts";
import { pathToLeaf, type TreeNodeRef } from "../../core/tree/nodes.ts";

interface RollingTrees {
  full: SessionTreeBuilder;
  context: ContextTreeBuilder;
  display: DisplayTreeBuilder;
}

function rollingTrees(
  onInvalid: OnInvalid,
  byEntryId: ReadonlyMap<EntryId, SessionEntry>,
): RollingTrees {
  const full = new SessionTreeBuilder(onInvalid);
  const context = new ContextTreeBuilder(full, byEntryId);
  return {
    full,
    context,
    display: new DisplayTreeBuilder(full, context, byEntryId),
  };
}

/** One session's resolved entries and the trees over them. */
export class SessionTree {
  /** Complete entries, first-wins per uuid and never cleared: an entry is
   *  immutable per uuid, so a same-file rescan (or `/fork`'s re-persisted
   *  entries) rebuilds only the trees over this map. */
  readonly byEntryId = new Map<EntryId, SessionEntry>();
  /** tool_use id → tool name over every entry held, so a tool_result can
   *  name its tool. */
  readonly toolCalls = new Map<string, ToolCall>();
  private readonly onInvalid: OnInvalid;
  private trees: RollingTrees;

  constructor(onInvalid: OnInvalid) {
    this.onInvalid = onInvalid;
    this.trees = rollingTrees(onInvalid, this.byEntryId);
  }

  get contextTree(): ContextTree {
    return this.trees.context.tree;
  }

  get displayTree(): DisplayTree {
    return this.trees.display.tree;
  }

  /** The file-side leaf: the context tree's leaf over the entries held,
   *  always a node of `displayTree`/`contextTree`. */
  get leaf(): TreeNodeRef | null {
    return this.contextTree.leaf;
  }

  /** A resolved entry into the trees; a uuid-less one never reaches
   *  them. */
  push(entry: SessionEntry): void {
    if (entry.uuid === undefined) {
      return;
    }
    if (!this.byEntryId.has(entry.uuid)) {
      this.byEntryId.set(entry.uuid, entry);
      trackToolCalls(entry, this.toolCalls);
    }
    this.trees.full.push(entry);
    this.trees.context.push();
    this.trees.display.push();
  }

  /** The file was replaced under this id: the trees restart from nothing,
   *  the payloads stay (the new tracker re-emits every uuid). */
  resetTrees(): void {
    this.trees = rollingTrees(this.onInvalid, this.byEntryId);
  }

  /** The display path to `leaf`: a hidden relinked leaf renders as the
   *  visible node that carries it. */
  pathToLeaf(): TreeNodeRef[] {
    const leaf = this.leaf;
    const visibleLeaf =
      leaf === null ? null : this.displayTree.nearestVisibleNode(leaf);
    return pathToLeaf(
      this.displayTree.parentMap,
      this.byEntryId,
      visibleLeaf ?? null,
    );
  }
}

/** A `SessionTree` per session with resolved nodes, living as long as the
 *  agent state has the session. */
export class SessionTrees {
  private readonly sessionTrees = new Map<SessionId, SessionTree>();
  private readonly onInvalid: OnInvalid;

  constructor(onInvalid: OnInvalid) {
    this.onInvalid = onInvalid;
  }

  get(sessionId: SessionId): SessionTree | undefined {
    return this.sessionTrees.get(sessionId);
  }

  /** Adds a resolved node's entry to `sessionId`'s trees. A node that
   *  records a file switch resets those trees first. A node resolved
   *  since the seed also drops the sessions absent from its state. */
  apply(sessionId: SessionId, resolvedNode: ResolvedNode): void {
    switch (resolvedNode.kind) {
      case "history":
        this.sessionTreeFor(sessionId).push(resolvedNode.entry);
        break;
      case "pendingAtSeed":
      case "subscription": {
        const sessionTree = this.sessionTreeFor(sessionId);
        if (resolvedNode.sessionEvent?.kind === "sessionFileChanged") {
          sessionTree.resetTrees();
        }
        const entry = resolvedNodeEntry(resolvedNode);
        if (entry !== undefined) {
          sessionTree.push(entry);
        }
        for (const heldSessionId of this.sessionTrees.keys()) {
          if (!(heldSessionId in resolvedNode.state.sessions)) {
            this.sessionTrees.delete(heldSessionId);
          }
        }
        break;
      }
    }
  }

  private sessionTreeFor(sessionId: SessionId): SessionTree {
    let sessionTree = this.sessionTrees.get(sessionId);
    if (sessionTree === undefined) {
      sessionTree = new SessionTree(this.onInvalid);
      this.sessionTrees.set(sessionId, sessionTree);
    }
    return sessionTree;
  }
}
