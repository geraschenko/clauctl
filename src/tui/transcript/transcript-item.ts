import type { NodeId } from "../../core/ids.ts";
import type { Component } from "@earendil-works/pi-tui";
import type { AssistantMessageComponent } from "../components/assistant-message.ts";
import type { ElementComponent } from "../components/element.ts";
import type { ToolExecutionComponent } from "../components/tool-execution.ts";
import type { UserTurnComponent } from "../components/user-turn.ts";

export interface ItemKey {
  /** The uuid the item rendered under (`renderedNodeIds`' key); undefined
   *  for an unkeyed item (see `TranscriptItems`). Several items can share a
   *  uuid: every message has one uuid and (assistant) one content block,
   *  but `appendMessage` makes a top-level item per thing the user can
   *  fold or expand — a tool_use message yields its assistant item plus a
   *  tool item — so a uuid keys a contiguous run of one or more items. */
  nodeId: NodeId | undefined;
}

export interface AssistantItem extends ItemKey {
  kind: "assistant";
  component: AssistantMessageComponent;
}

export interface ToolItem extends ItemKey {
  kind: "tool";
  component: ToolExecutionComponent;
}

export interface PlainItem extends ItemKey {
  kind: "plain";
  component: Component;
}

/** A user turn's views as one component (prompt text, command, output). */
export interface UserTurnItem extends ItemKey {
  kind: "userTurn";
  component: UserTurnComponent;
}

/** One element standing alone (an attachment, an unknown call's result
 *  or hook output, a marker, a summary); renders nothing at hidden. */
export interface ElementItem extends ItemKey {
  kind: "element";
  component: ElementComponent;
}

export type TranscriptItem =
  AssistantItem | ToolItem | PlainItem | UserTurnItem | ElementItem;

/** A stream's item: the only unkeyed assistant item there is (subagent
 *  streams are nested, not items). */
export const isOpenStream = (item: TranscriptItem): boolean =>
  item.kind === "assistant" && item.nodeId === undefined;
