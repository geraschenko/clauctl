import type { NoticeElement, UserTurnPart } from "../element/index.ts";
import type { UserTextKind } from "../../core/session/entry-predicates.ts";
import type { HookOutputKind } from "../../core/session/hook-output.ts";

/** What a presentation policy maps to an `ExpansionLevel`. Every element
 *  has a concrete kind (a tool always has its name); policy rules match
 *  kinds through patterns. */
export type ElementKind =
  /** Prompt and contextTag views. */
  | { readonly kind: "prompt" }
  /** A user's commands and their output, one kind per part. */
  | { readonly kind: "slashCommand" }
  | { readonly kind: "slashCommandOutput" }
  | { readonly kind: "bashInput" }
  | { readonly kind: "bashOutput" }
  | { readonly kind: "assistantText" }
  | { readonly kind: "thinking" }
  /** A thinking block whose text the API redacted: only its amount
   *  shows, at every level above coalesced. */
  | { readonly kind: "thinkingRedacted" }
  | { readonly kind: "compactSummary" }
  | { readonly kind: "compactBoundary" }
  /** An `other` element: system entries besides the boundary,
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
  /** A call with what it absorbed: its result and hook outputs. */
  | { readonly kind: "tool"; readonly name: string }
  | { readonly kind: "attachment"; readonly type: string }
  /** A notice, by its `notice` name. */
  | { readonly kind: "notice"; readonly notice: NoticeElement["notice"] }
  /** A hook output other than allow feedback, by its `hookEvent`. */
  | {
      readonly kind: "hook";
      readonly event: string;
      readonly output: HookOutputKind;
    }
  /** The user's typed allow feedback (clauctl's own PostToolUse and
   *  PostToolUseFailure hooks): user input. */
  | { readonly kind: "allowFeedback" };

export function sameElementKind(a: ElementKind, b: ElementKind): boolean {
  if (a.kind === "tool" && b.kind === "tool") {
    return a.name === b.name;
  }
  if (a.kind === "attachment" && b.kind === "attachment") {
    return a.type === b.type;
  }
  if (a.kind === "notice" && b.kind === "notice") {
    return a.notice === b.notice;
  }
  if (a.kind === "hook" && b.kind === "hook") {
    return a.event === b.event && a.output === b.output;
  }
  return a.kind === b.kind;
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
  return { kind: part.kind };
}
