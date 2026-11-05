// Usage sketch for phase B of docs/specs/hook-events.md: the types, and
// the call sites that use them. Not compiled; implementation makes it real.
//
// FRICTION LIST (each awkward call site, with its answer)
//
// F1. The tree's attachment entry view parses the payload twice (kind for
//     `shown`, then again for `render`). Answer: one `attachmentElement`
//     builder, called by both (still two cheap parses; the EntryView
//     interface carries content, not elements, until step 4).
// F2. A hook element at coalesced needs a clause. wireTextRendering's
//     clause is keyed by attachment type. Answer: renderHookOutput builds
//     its own clause, kind `hook{event, output}`, phrase
//     `PostToolUse context` / `2×PostToolUse context`.
// F3. The hidden-call rule needs the call's level inside elementLevel.
//     Answer: `levelOf` already takes any ElementKind, so elementLevel asks
//     it for `tool(call.name)`; no signature change.
// F4. The TUI attaches only strings to its tool component
//     (`addHookContext(text)`). Answer: it stays (contexts only, filtered
//     by `detail.kind`) until step 5 holds a ToolElement with
//     `hookOutputs`.
// F5. `hookName` vs `hookEvent`: the key reads `hookEvent`. `hookName`
//     is `<event>:<matched value>` except on a non-tool event's
//     hook_additional_context (`SessionStart`, beside its hook_success's
//     `SessionStart:startup`), so keying on it would split one hook's
//     outputs. The matched value of a tool event is its call's name,
//     which the hidden-call rule already uses. Views show `hookName`.
// F6. The tree's elementsBody levels `{kind, render}` items by
//     levelOf(kind), not elementLevel, so the hidden-call rule can't
//     reach it. Answer: `shown` levels with elementLevel and drops the
//     hidden entry; past that the two agree (a hook element never rises),
//     so render passes `elementKind(element)`, now exported. Step 4's
//     elementsBody over Element[] removes the seam.
// F7. The TUI renders a non-context hook output as an AttachmentComponent
//     under `attachment:<type>`, which the default hides; `--show hook:…`
//     would do nothing there. Answer: AttachmentComponent holds an
//     `AttachmentElement | HookOutputElement` and delegates to
//     elementView.render and elementLevel, whose exhaustive switches
//     already tell the two apart; no component branches on it, so no
//     separate HookOutputComponent (it would add a TranscriptItem variant
//     and duplicate the layout). Contexts stay under their tool until
//     step 5.
// F8. `KindPattern`'s `family` couldn't hold hook's two parameters.
//     Answer: one pattern variant per parameterized kind, each parameter
//     optional; plain kinds match exactly (PlainElementKind).

// ─── src/core/session/hook-output.ts (new; replaces file.ts's
//     HookAdditionalContext and hookAdditionalContext) ─────────────────

/** A `hook_*` attachment's payload, its names as on the wire
 *  (`toolUseID` → `toolUseId`); shapes pinned by tests/sdk/hook-events/. */
export interface HookOutput {
  readonly hookName: string;
  readonly hookEvent: string;
  readonly toolUseId: string;
  readonly detail: HookOutputDetail;
}

export type HookOutputDetail =
  /** hook_additional_context */
  | { readonly kind: "context"; readonly content: readonly string[] }
  /** hook_success: any non-empty stdout; `content` is "" when the stdout
   *  was JSON (its parts land in their own entries). */
  | {
      readonly kind: "stdout";
      readonly content: string;
      readonly stdout: string;
      readonly stderr: string;
      readonly exitCode: number;
      readonly command: string;
      readonly durationMs: number;
    }
  /** hook_system_message */
  | { readonly kind: "message"; readonly content: string }
  /** hook_non_blocking_error */
  | {
      readonly kind: "error";
      readonly stdout: string;
      readonly stderr: string;
      readonly exitCode: number;
      readonly command: string;
      /** Undefined for exit 2 (an event that can't block). */
      readonly durationMs: number | undefined;
    }
  /** hook_blocking_error: exit 2 whose stderr is fed to the agent. */
  | {
      readonly kind: "blocked";
      readonly blockingError: string;
      readonly command: string;
    }
  /** hook_stopped_continuation: exit 2 that ends the turn. */
  | { readonly kind: "stopped"; readonly message: string };

export type HookOutputKind = HookOutputDetail["kind"];

/** The events whose hook output always names a call (its `toolUseId`
 *  is the call's id); every other event's never does. Kept by
 *  tests/sdk/hook-events/timeline.ts, which marks a hook entry that
 *  disagrees. */
export const CALL_HOOK_EVENTS: ReadonlySet<HookEvent> = new Set([
  "PreToolUse",
  "PostToolUse",
  "PostToolUseFailure",
]);

/** Undefined for any other type or a malformed payload (an attachment
 *  element then). */
export declare function hookOutputOf(
  attachment: unknown,
): HookOutput | undefined;

// ─── src/view/element/element.ts ─────────────────────────────────────

/** A well-formed `hook_*` attachment (hookOutput). */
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

export interface ToolElement {
  // …unchanged fields…
  /** Every hook output naming this call, in input order. */
  readonly hookOutputs: readonly HookOutput[];
}

// ─── src/view/element-view/element-kind.ts ───────────────────────────

export type ElementKind =
  // …existing kinds…
  | {
      readonly kind: "hook";
      readonly event: string;
      readonly output: HookOutputKind;
    }
  /** The user's typed allow feedback (clauctl's own PostToolUse and
   *  PostToolUseFailure hooks): user input. */
  | { readonly kind: "allowFeedback" };

// sameElementKind gains: hook ↔ hook compares event and output.

// ─── src/view/presentation-policy/policy.ts ──────────────────────────

/** The kinds without parameters (`prompt`, `thinking`, `allowFeedback`,
 *  …): a pattern names one exactly. */
export type PlainElementKind = Exclude<
  ElementKind,
  { readonly kind: "tool" | "attachment" | "hook" }
>;

/** One variant per parameterized kind, each parameter undefined for `*`;
 *  plain kinds match exactly. A pattern only ever competes with patterns
 *  of the same kind, so specificity is 1 + the parameters it fixes. */
export type KindPattern =
  | { readonly match: "any" }
  | { readonly match: "plain"; readonly elementKind: PlainElementKind }
  /** `tool:<Name|*>` */
  | { readonly match: "tool"; readonly name: string | undefined }
  /** `attachment:<type|*>` */
  | { readonly match: "attachment"; readonly type: string | undefined }
  /** `hook:<Event|*>:<output|*>` */
  | {
      readonly match: "hook";
      readonly event: string | undefined;
      readonly output: HookOutputKind | undefined;
    };

/** Higher is more specific; undefined when the pattern does not match.
 *  Equals: the last rule wins (policyLevel). */
function matchSpecificity(
  pattern: KindPattern,
  elementKind: ElementKind,
): number | undefined {
  switch (pattern.match) {
    case "any":
      return 0;
    case "plain":
      return sameElementKind(pattern.elementKind, elementKind) ? 1 : undefined;
    case "tool":
      return elementKind.kind === "tool"
        ? paramsSpecificity([[pattern.name, elementKind.name]])
        : undefined;
    case "attachment":
      return elementKind.kind === "attachment"
        ? paramsSpecificity([[pattern.type, elementKind.type]])
        : undefined;
    case "hook":
      return elementKind.kind === "hook"
        ? paramsSpecificity([
            [pattern.event, elementKind.event],
            [pattern.output, elementKind.output],
          ])
        : undefined;
  }
}

/** 1 + the fixed parameters when every fixed one equals the kind's;
 *  undefined otherwise. */
function paramsSpecificity(
  params: readonly (readonly [string | undefined, string])[],
): number | undefined {
  let specificity = 1;
  for (const [patternValue, kindValue] of params) {
    if (patternValue !== undefined) {
      if (patternValue !== kindValue) {
        return undefined;
      }
      specificity += 1;
    }
  }
  return specificity;
}

// Rename with it: every `kind: ElementKind` parameter phase B touches
// (policyLevel, levelOf callbacks, elementLevel, transcriptLevel,
// eventsLevel) becomes `elementKind`.

// ─── src/view/presentation-policy/show-arg.ts ────────────────────────

// SHOW_KIND_STRINGS gains "allow-feedback", "hook:<Event|*>:<output|*>";
// KIND_BY_SHOW_STRING gains ["allow-feedback", { kind: "allowFeedback" }].
// parsePattern: `hook:<event>:<output>`; <event> is `*` or one of the
// SDK's HOOK_EVENTS, <output> `*` or a HookOutputKind; anything else is
// a UsageError naming the accepted values.
//   --show hook:PostToolUse:context=hidden
//   --show hook:*:error=one-line
//   --show hook:Stop:*=expanded
//   --show allow-feedback=expanded

// ─── src/view/presentation-policy/presets.ts ─────────────────────────

// `exact(kind, level)` becomes `plain(elementKind, level)` and
// `tool(name, level)`; the attachment family rule is
// `{ match: "attachment", type: undefined }`.
function anyEventHook(
  output: HookOutputKind,
  level: ExpansionLevel,
): PolicyRule {
  return { pattern: { match: "hook", event: undefined, output }, level };
}

export const DEFAULT_SOURCE: PolicySource = [
  // …existing rules…
  // User-typed text shows in full, as prompts do.
  plain({ kind: "allowFeedback" }, "expanded"),
  anyEventHook("context", "hidden"),
  anyEventHook("stdout", "hidden"),
  // message, error, blocked, stopped: collapsed by `*`.
];

// CONVERSATION_SOURCE: unchanged; every hook output hidden by `*`
// (allow feedback too: conversation hides its tools, and the hidden-call
// rule would hide it anyway).

// ─── src/view/element-view/element-level.ts ──────────────────────────

export function elementLevel<Level extends ExpansionLevel>(
  element: Element,
  levelOf: (elementKind: ElementKind) => Level,
): Level | "collapsed" {
  // A hook output of a hidden call is hidden with it. Returning the
  // call's own level keeps the `Level` type: `"hidden"` is not a `Level`
  // to tsc (format events' levelOf never gives hidden).
  if (element.kind === "hookOutput" && element.call !== undefined) {
    const callLevel = levelOf({ kind: "tool", name: element.call.name });
    if (callLevel === "hidden") {
      return callLevel;
    }
  }
  const level = levelOf(elementKind(element));
  return level !== "hidden" && risesToCollapsed(element)
    ? atLeastCollapsed(level)
    : level;
}

/** The element's policy key (exported: the tree's elementsBody levels
 *  by kind until step 4; F6). */
export function elementKind(element: Element): ElementKind {
  switch (element.kind) {
    // …
    case "hookOutput":
      return isAllowFeedback(element.hookOutput)
        ? { kind: "allowFeedback" }
        : {
            kind: "hook",
            event: element.hookOutput.hookEvent,
            output: element.hookOutput.detail.kind,
          };
  }
}
// risesToCollapsed: "hookOutput" → false; "tool" →
// abnormal stop || element.hookOutputs.some(isAllowFeedback).

// ─── src/view/element-view/hook-output-element-view.ts (new; replaces
//     hook-context-element-view.ts, attachment-view/hook-success.ts and
//     attachment-view/hook-additional-context.ts) ─────────────────────

/** Coalesced: a clause (`2×PostToolUse context`); one-line: the output's
 *  line under its hook name (`PostToolUse:Bash: …`, `Stop error (exit 1):
 *  …`; a stdout with empty `content` shows its raw stdout); collapsed and
 *  above: its block, allow feedback as typed and never cut, stderr lines
 *  in `style.error`. */
export declare function renderHookOutput(
  element: HookOutputElement,
  level: ShownLevel,
  style: Style,
  maxChars: number,
): TextRendering;

// hook-output-block.ts: isAllowFeedback(hookOutput: HookOutput): boolean
// (a context whose text allowFeedbackOf recognises);
// hookOutputBlock(hookOutput: HookOutput, style: Style): ViewBlock, which
// renderTool's body maps over element.hookOutputs. It styles each stderr
// line on its own: the TUI splits block text into lines and wraps each
// in grey, so one escape around several lines would colour only the
// first. The tree and `format` pass PLAIN_STYLE, so truncateText never
// measures an escape.

// ─── src/view/entry-view/attachment-view.ts (the tree) ───────────────

/** The attachment's element: a hook output with its call, else the
 *  attachment itself. */
function attachmentElement(
  content: AttachmentContent,
  callOf: (toolCallId: string) => ToolCall | undefined,
): HookOutputElement | AttachmentElement {
  const parsed = hookOutputOf(content.payload);
  return parsed === undefined
    ? {
        kind: "attachment",
        type: content.type,
        payload: content.payload,
        wireTexts: content.wireTexts,
      }
    : {
        kind: "hookOutput",
        hookOutput: parsed,
        call: callOf(parsed.toolUseId),
        wireTexts: content.wireTexts,
      };
}

export const attachmentEntryView: EntryView<AttachmentContent> = {
  // glyph and size unchanged
  shown: (content, toolCalls, levelOf) =>
    elementLevel(
      attachmentElement(content, (id) => toolCalls.get(id)),
      levelOf,
    ) === "hidden"
      ? undefined
      : content,
  render(_entry, shown, toolCalls, levelOf, maxChars) {
    const element = attachmentElement(shown, (id) => toolCalls.get(id));
    // elementView.render dispatches on the element's kind; the tree's
    // lines carry no ANSI.
    const render = (level: ShownLevel) =>
      elementView.render(element, level, { style: PLAIN_STYLE, maxChars });
    return {
      header: joinedHeader(
        [renderingHeader(render("one-line")) ?? ""],
        maxChars,
      ),
      // F6: levelOf(elementKind) equals elementLevel here, since `shown`
      // already dropped the hidden ones and a hook element never rises.
      ...elementsBody(
        [{ kind: elementKind(element), render }],
        levelOf,
        maxChars,
      ),
    };
  },
};

// ─── src/tui/transcript/transcript.ts (until step 5) ─────────────────

//   case "attachment": {
//     const element = attachmentElement(content, (id) => this.toolComponents.get(id)?.call);
//     if (element.kind === "hookOutput" && element.hookOutput.detail.kind === "context") {
//       this.attachHookContext(
//         element.hookOutput,
//         element.hookOutput.detail.content,
//         entry.uuid,
//       ); // F4
//       return;
//     }
//     if (!this.firstRender(entry.uuid)) return;
//     this.addItem({
//       kind: "attachment",
//       uuid: entry.uuid,
//       component: new AttachmentComponent(element, this.levelOf(element)),
//     }, part);
//     return;
//   }
//
//   private levelOf(element: Element): ExpansionLevel {
//     return elementLevel(element, (elementKind) =>
//       transcriptLevel(elementKind, this.presentationPolicy, this.transcriptToggles));
//   }
//
//   private applyAttachmentLevels(): void {
//     for (const item of …) {
//       if (item.kind === "attachment") {
//         item.component.setExpansionLevel(this.levelOf(item.component.element));
//       }
//     }
//   }

// ─── src/tui/components/attachment.ts ───────────────────────────────

/** A standalone attachment or hook output at its transcript level. */
export declare class AttachmentComponent extends CachedLinesComponent {
  readonly element: AttachmentElement | HookOutputElement;
  constructor(
    element: AttachmentElement | HookOutputElement,
    level: ExpansionLevel,
  );
  setExpansionLevel(level: ExpansionLevel): void;
  coalescedClauses(): readonly CoalescedClause[] | undefined;
  // viewRendering(level, maxChars): TextRendering =
  //   elementView.render(this.element, level, { style: ANSI_STYLE, maxChars });
  // computeLines draws the header only when defined (undefined at
  // collapsed and expanded). The `attachmentType` getter goes.
}

// attachmentElement moves to src/view/element/element-builders.ts: the
// tree and the TUI both build with it (one builder, two callers). It
// takes `callOf` since the tree has a ToolCall map and the TUI has tool
// components: ToolExecutionComponent's `toolName` becomes
// `readonly call: ToolCall` (its args included).
