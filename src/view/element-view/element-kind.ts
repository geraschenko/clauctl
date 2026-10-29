import type { RenderBlock, UserTurnPart } from "../element/index.ts";
import type { UserTextKind } from "../../core/session/entry-predicates.ts";

/** What a presentation policy maps to an `ExpansionLevel`. Every element
 *  has a concrete kind (a tool always has its name); policy rules match
 *  kinds through patterns (presentation policy stage 3). */
export type ElementKind =
  /** Prompt and contextTag views. */
  | { readonly kind: "prompt" }
  /** slashCommand, bashInput and their output views. */
  | { readonly kind: "command" }
  | { readonly kind: "assistantText" }
  | { readonly kind: "thinking" }
  | { readonly kind: "compactSummary" }
  | { readonly kind: "compactBoundary" }
  /** EntryContent's `other`: system entries besides the boundary,
   *  unclassified entries. */
  | { readonly kind: "other" }
  /** Text of a user turn that is not a human prompt (isMeta text, task
   *  notifications, other CLI-injected user text). */
  | { readonly kind: "injected" }
  /** The CLI's interrupted-request marker. */
  | { readonly kind: "interrupt" }
  /** A session control `format messages` prints (a model or
   *  permission-mode change, queued input). */
  | { readonly kind: "control" }
  /** A call with what it absorbed: its result and hook context. */
  | { readonly kind: "tool"; readonly name: string }
  | { readonly kind: "attachment"; readonly type: string };

export function sameElementKind(a: ElementKind, b: ElementKind): boolean {
  if (a.kind === "tool" && b.kind === "tool") {
    return a.name === b.name;
  }
  if (a.kind === "attachment" && b.kind === "attachment") {
    return a.type === b.type;
  }
  return a.kind === b.kind;
}

export function blockElementKind(block: RenderBlock): ElementKind {
  switch (block.type) {
    case "thinking":
      return { kind: "thinking" };
    case "text":
      return { kind: "assistantText" };
    case "toolCall":
      return { kind: "tool", name: block.name };
  }
}

/** Text (prompt, contextTag) takes the turn's `textKind`; the rest is a
 *  command or its output. */
export function userTurnPartElementKind(
  part: UserTurnPart,
  textKind: UserTextKind,
): ElementKind {
  if (part.kind === "prompt" || part.kind === "contextTag") {
    return { kind: textKind };
  }
  return { kind: "command" };
}
