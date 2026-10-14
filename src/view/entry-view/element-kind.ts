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
