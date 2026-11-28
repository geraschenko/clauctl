# Stage 1: views — `format` and the tree render tools through ToolView

> Stage 1 of docs/specs/presentation-policy.md ("Implementation order").
> Status: **implemented** (commit 016575f); superseded in part by
> stage-1.5-level-aware-views.md.
> (2026-10-12, task 9f746fa4).
>
> The user manages all git operations; implementing agents must not
> commit, stage, or otherwise mutate git state.

# SPEC

## Problem

The overview's ToolView interface exists only in the TUI's shape:
`header` may be undefined, `resultSummary`/`resultBody` hard-code two
forms, and the generic expanded form lives in `ToolExecutionComponent`.
`format messages`/`events` bypass the views entirely
(`formatToolResult`, `assistantBody` in src/format/sdk-message.ts), the
pending-ask line prints truncated JSON (`askDetail`,
src/format/events.ts), and the tree names results `Name: ok` because it
tracks only call id → tool name. Stage 1 changes the interfaces and
routes every consumer through them; there is no policy yet (stage 2).

## Success criteria

1. `format messages`/`events` render every tool call and result outside
   coalesced runs through its `ToolView`; `sdk-message.ts` has no tool-result rendering of its
   own (`formatToolResult` is gone).
2. When `prompt` stops on an AskUserQuestion ask, its output shows the
   tool use id, every question and every option label (test over the
   pending-ask line).
3. In `format tree --filter all`, an AskUserQuestion call line shows its
   questions and its result line its answers; every result line shows
   the resolved one-line header instead of `Name: ok`.
4. `--tool-results` accepts `summary` (collapsed) and `full` (expanded);
   `none` and `--max-error-lines` are removed.
5. The TUI's rendering is unchanged except that a tool's expanded form
   comes from its view: AskUserQuestion's adds option descriptions and
   previews; Edit's and Write's no longer show the JSON arguments; a
   view with its own collapsed summary shows that summary first in its
   expanded form. Further intended differences: an unviewed call's
   header shows its identifying arguments; a collapsed multi-line error
   shows its first line and the expand hint; AskUserQuestion's resolved
   collapsed body shows every question with its option labels.
6. Any Claude Code behaviour newly relied on is pinned in `tests/sdk/`
   or `scripts/tui-parity/`, and the code names the pin.
7. No hint names a hard-coded key: the views' expand hints, the fold
   run's (src/tui/transcript/fold-run.ts) and the compact summary's
   (src/tui/transcript/compact-summary.ts) come from the TUI's
   keybindings (`app.tools.expand`); `format` output has none.
8. `npm run ready` passes.

## Type design

src/format/entry-view/tool-view/tool-view.ts:

```ts
export interface ToolHeader {
  readonly name?: string;
  readonly description?: string;
  readonly arg?: string;
  /** Short result-derived outcome; absent while pending. */
  readonly outcome?: string;
}

export type BodyLevel = "collapsed" | "expanded";

export interface ToolBlock {
  readonly text: string;
  /** "result": a ⤷ block (error-styled for an error result);
   *  "plain": unstyled, every line hanging (Edit's diff). */
  readonly kind: "result" | "plain";
}

export interface ToolView<A> {
  /** Every non-hidden level; varies with pending vs resolved, not with
   *  the level. */
  header(args: A, context: ToolViewContext, result?: RenderToolResult): ToolHeader;
  /** The TUI hides the call while pending (its dialog presents it);
   *  `format` and the tree ignore this. */
  readonly hiddenWhilePending?: true;
  headerLink?(args: A): string | undefined;
  /** By convention, "expanded" carries every piece of information
   *  "collapsed" does (not necessarily as a text prefix). */
  body(
    args: A,
    level: BodyLevel,
    context: ToolViewContext,
    result?: RenderToolResult,
  ): ToolBlock[];
  foldLabel?(count: number, style: Style): string;
}
```

`resultSummary` and `resultBody` are removed. `defaultToolView.body`
holds the generic forms; views delegate to it as they delegate to
`resultSummary` today:

- collapsed, resolved: one result block, `collapsedOutputSummary` of the
  content for a success; for an error, its first line, followed by
  `expandHint` when the error has more lines and a hint is present;
- expanded, resolved: one result block, JSON args, blank line, full
  content (today's `ToolExecutionComponent.bodyLines`);
- pending: collapsed `[]`, expanded one result block of the JSON args;
- header: `arg` is the call's identifying arguments, the text
  `formatToolArguments` builds today (preferred keys, else one-line
  JSON), untruncated (sinks truncate). `formatToolArguments` and
  `PREFERRED_ARG_KEYS` move from sdk-message.ts to tool-view/args.ts.

`ToolViewContext` gains the expand hint:

```ts
export interface ToolViewContext {
  readonly cwd: string | undefined;
  readonly style: Style;
  /** "(ctrl+o to expand)", built by the TUI from its `app.tools.expand`
   *  binding; absent outside the TUI, where no hint is shown. */
  readonly expandHint?: string;
}
```

`collapsedOutputSummary(content, expandHint)` and Write's `… +N lines`
marker use it; `EXPAND_HINT` is removed.

Per-view bodies that change shape:

- Edit: stage 1 keeps the diff at both levels, with a TODO naming stage
  2 (diff expanded-only once `tool:Edit` defaults to expanded); expanded
  is summary plus diff, without JSON arguments.
- Write: stage 1 keeps today's collapsed body (summary plus the 10-line
  preview), with a TODO naming stage 2 (collapsed becomes the summary
  only once `tool:Write` defaults to expanded); expanded is the summary
  plus every numbered line.
- Every other view: its `resultSummary` becomes its collapsed body. Its
  expanded body is that summary block followed by the generic expanded
  body, so structured information (Agent's totals, WebSearch's count)
  survives expansion; a view whose collapsed body is the generic one
  uses the generic expanded body alone.
- Fallbacks: for an error result, or when a view cannot read its
  structured result, Edit and Write delegate to the generic body at the
  same level (Write keeps `Error writing file` as its collapsed error
  text). Every expanded fallback therefore shows the full result content.

One shared one-line rendering of a header (new file
tool-view/one-line-header.ts), used by the tree, `format entries`,
`format messages`/`events` and the pending-ask line:

```ts
export function oneLineHeader(
  toolName: string,
  header: ToolHeader,
  isError: boolean,
  maxChars: number,
): string;
```

One shared text rendering of a call or result for `format` (new file
src/format/tool-text.ts), used by the messages path, the events path
and the pending-ask line, so the layout below is implemented once:

```ts
/** The oneLineHeader line, then the body blocks laid out as in
 *  "`format` layout"; `result` absent → the pending call. */
export function toolText(
  call: ToolCall,
  level: BodyLevel,
  maxChars: number,
  result?: RenderToolResult,
): string;
```

Its `ToolViewContext` is `{ cwd: undefined, style: PLAIN_STYLE }`:
`format` paths are not abbreviated (the projected messages carry no
cwd). `maxChars` is `--max-tool-arg-chars`.

Call tracking (src/core/session/track-tool-calls.ts, replacing
track-tool-names.ts):

```ts
export interface ToolCall {
  readonly name: string;
  readonly input: unknown;
}
export function trackToolCalls(
  entry: SessionEntry,
  toolCalls: Map<string, ToolCall>,
): void;
```

`EntryView.summary(entry, toolCalls: ReadonlyMap<string, ToolCall>,
maxChars)`; `FormatState.toolNames` becomes `toolCalls: Map<string,
ToolCall>`.

AttachmentView (attachment-view/attachment-view.ts): `summary` is
renamed `header(payload, maxChars): string`. `body` is not added in
this stage (it has no consumer yet).

`MessageFormatOptions.toolResults: "summary" | "full"`; `maxErrorLines`
is removed.

`oneLineHeader` renders `[Name: description — arg → outcome]`: `Name`
is the header's `name`, else the tool name (never clipped, as today);
absent parts (and their `—`/`→`) are omitted; each other part is
one-lined and truncated to `maxChars` with an ellipsis
(`truncateText(oneLine(part), maxChars)`), since `format` has no later
width-limiting sink. For an error result without a
view-set outcome, the outcome is `error`, so every view's error is
identified in plain text. In stage 1, views setting `outcome` are
AskUserQuestion (the answers, joined `·`, in question order) and
Edit (`+a -r`). The TUI header ignores `outcome` in stage 1.

The identifying-arguments text (`PREFERRED_ARG_KEYS` and
`formatToolArguments` without truncation, as `identifyingArgs(args):
string`) moves to tool-view/args.ts; the coalesced-run line keeps its
current output by truncating it as `formatToolArguments` does today.

Result conversion: `toolResultsOf`'s body becomes
`toolResultsOfContent(content, toolUseResult): RenderToolResult[]` in
sdk-render.ts; `toolResultsOf(message)` and the tree's result line
(`entry.message.content`, `entry.toolUseResult`) both call it. A tree
result line takes its call and header from the entry's first result
and its error status (`isError`, and the `✗` glyph) from all of them —
an error if any result failed, as today.

## Data flow

- **Messages path.** `assistantBody` records each call in
  `formatState.toolCalls` and renders it as
  `oneLineHeader(name, view.header(input, ctx))` plus
  `view.body(input, level, ctx)` (pending). `formatUser` looks the call
  up and renders a result as
  `oneLineHeader(name, view.header(input, ctx, result))` plus
  `view.body(input, level, ctx, result)`. `level` comes from
  `toolResults`. Coalesced runs are unchanged (run lines, absorption,
  off under `full`).
- **Pending-ask line.** `[pending permission <toolUseId>: <oneLineHeader>
  (task <id>)]` on one line, as today but with the header for the
  arguments; the view's collapsed pending body follows on the next lines
  (`toolText` layout). `permission requested` events use the same form.
- **Tree / entries.** Builders feed `trackToolCalls`; a tool-call part is
  `oneLineHeader` of the pending header, a tool-result entry
  `oneLineHeader` of the resolved header (call looked up by
  `tool_use_id`, result read from the entry).
- **TUI.** `ToolExecutionComponent` returns no lines for a pending call
  whose view has `hiddenWhilePending`, and draws `view.body(...,
  expanded ? "expanded" : "collapsed", ...)` blocks by kind; a result
  block is error-styled for an error result at the collapsed level only
  (today's styling). The expand hint is read at render time,
  `keyLabel(getKeybindings(), "app.tools.expand")` formatted as
  `(<key> to expand)` (the pattern question-prompt.ts uses), so
  `/reload-keybindings` takes effect on the next render; an unbound
  action gives no hint. The same applies to every hard-coded hint:
  tool-execution.ts (including the nested-subagent hint),
  user-command.ts (a `collapsedOutputSummary` caller), fold-run.ts and
  compact-summary.ts.

## `format` layout

No wrapping and no generated ANSI (views get `PLAIN_STYLE`; escape codes
inside tool output pass through, as today). A call or result
renders its `oneLineHeader` line, then its blocks: a result block's
first line is `⤷ text` and its later lines are indented two spaces; a
plain block's lines are all indented two spaces. Width is the sink's
concern: views produce logical lines, `body` takes no width.

## AskUserQuestion

- Header: arg `· q1 · q2 · …` (the questions); name as today once
  resolved; `outcome` the answers. Never undefined; `hiddenWhilePending:
  true`.
- Bodies (one result block; examples for two questions):

  Collapsed, pending or declined:
  ```
  · Which library? (date-fns / luxon)
  · Which format? (ISO / RFC 2822)
  ```
  Collapsed, answered (the answer is what the user picked or typed;
  notes follow indented; a question without an answer has no `→` line):
  ```
  · Which library? (date-fns / luxon)
   → luxon
     needs timezone support
  · Which format? (ISO / RFC 2822)
   → ISO
  ```
  Expanded: each question's options on their own lines with
  descriptions, previews indented beneath their option, then the answer
  as collapsed:
  ```
  · Which library?
     - date-fns: Modular, functional
     - luxon: Immutable, timezone-aware
         DateTime.now().setZone("UTC")
   → luxon
     needs timezone support
  ```
- A non-string `description` or `preview` is treated as absent.
- Malformed or rejected input, or a success without readable structured
  answers: today's invalid-input header (malformed/rejected only) and
  the generic body.

## Edge cases

- A result whose call is unknown (stream started mid-turn, `tail`):
  rendered through `defaultToolView` under the name `tool`, as today.
- A result carrying `tool_use_result` with several `tool_result` blocks:
  `toolUseResult` stays unattributed (`toolResultsOf`), so views fall
  back to their generic body.

## Non-goals

- The policy, kinds, `--show`, `--full-tree` (stage 2); folds (stage 3).
- Holding AskUserQuestion's call back to join its result.
- Changing coalesced-run lines.

# IMPLEMENTATION IDEAS

## Decisions (Anton, 2026-10-12)

- A: AttachmentView `summary` → `header` only; `body` later, after a
  per-type pass (recorded in the overview).
- B: Edit's diff stays at both levels in stage 1, with a TODO.
- C: Write collapsed becomes summary only in stage 2; stage 1 keeps the
  preview with a TODO (as B).
- D: default header `arg` is the identifying arguments everywhere.
- E: `--max-error-lines` dropped; collapsed error = first line, plus
  the expand hint in the TUI.
- F: `expandHint` in `ToolViewContext`, built from the keybindings;
  fold-run and compact-summary hints too.
- G: `[Name: description — arg → outcome]`.
- H: no wrapping, no ANSI; no `width` parameter on `body`.

## Notes

- EntryView calls `toolResultsOfContent(messageContent(entry),
  entry.toolUseResult)`; no independent result conversion.
- `permission-views.ts` reads `header(...)?.arg`; drop the `?.`.
- Pins: the tree's result line newly relies on session entries'
  `toolUseResult` carrying the structured output (Edit hunks,
  AskUserQuestion answers). tests/sdk/ask-user-question.test.ts and
  api-context.test.ts mention it; the implementer names the assertion
  that pins it, or adds one.
- Fixtures to add: a pending call followed by its result under `full`
  (the expanded pending body repeats the args); orphan result; entry
  with several results; errors per view; prompt/tail pending-ask
  output; keybinding rebinding and unbinding.

# WORK LOG

**Instructions**: Update this section during each work session. Add new tasks, mark completed ones with [x], document decisions and problems encountered.

- [x] 2026-10-12: draft written from the overview; open questions A–H
      raised with Anton.
- [x] Resolve A–H; fold decisions into SPEC.
- [x] 2026-10-12: Anton's decisions on Write (preview kept with TODO), error
      hint, TUI hint sites applied.
- [x] 2026-10-12: reviewer (pictl 0b6233c1), two rounds; approved. Applied:
      error outcome for every view; Edit/Write fallbacks; render-time
      keybinding hints incl. user-command and subagent hint; shared
      `toolResultsOfContent`; AskUserQuestion examples; criteria 1/5
      qualified; summary-first expanded bodies; `tool-text.ts`;
      `identifyingArgs`; pending-ask envelope; truncation with ellipsis;
      aggregate error status in tree result lines.
- [x] 2026-10-12: Anton approved the spec and the AskUserQuestion example
      text; implementation next (after compaction).
- [x] Step 1 (2026-10-12): ToolView interface, views ported
      (`summarizedBody` in default-tool-view.ts is the shared
      summary-then-generic body), `ToolExecutionComponent` draws `body`,
      `expandHint(text)` in src/tui/keybindings.ts read at render time at
      all hint sites (cache keys include it); TUI tests install
      `CLAUCTL_KEYBINDINGS` as question-prompt.test.ts does. AskUserQuestion
      ported straight to its step-4 form. AttachmentView rename still open.
      Noticed: the generic permission dialog's first line now shows the
      identifying args (`mcp__probe__greet({"name":"Anton"})`) above its
      arg list — consequence of D; flag to Anton. AskUserQuestion's TUI
      header gains the questions as its arg (header is level-independent).
- [x] Step 2 (2026-10-12): `trackToolCalls`, `toolResultsOfContent`,
      `oneLineHeader` (tool-view/one-line-header.ts), `identifyingArgs` +
      `formatToolArguments` in args.ts; tree/entries result lines through
      the resolved header.
- [x] Step 3 (2026-10-12): src/format/tool-text.ts exports
      `toolTextLines(...): string[]` (not `toolText(): string`: the
      pending-ask line needs the header line apart from the body) and
      `UNKNOWN_TOOL_CALL`; sdk-message.ts `toolResultText` is the lookup +
      `toolTextLines` (no rendering of its own); events.ts `askText`.
      `none`/`--max-error-lines` removed; tests for them deleted (incl.
      "a render-dropped record still advances the cursor", whose only
      dropped record was a `none` result). Snapshots updated. A `⤷` block
      counts as raw text, so text after a tool result now gets its own
      `== assistant ==` header (block boundaries stay unambiguous); flag to
      Anton. docs/specs/format.md (implemented, history) gets a status-line
      pointer only.
- [x] Deleted docs/follow-ups/format-messages-tool-views.md; references in
      docs/follow-ups/click-to-expand.md, docs/specs/ask-user-question.md
      and the overview's status block repointed.
- [x] AttachmentView `summary` → `header`.
- [x] Step 4 (2026-10-12): AskUserQuestion bodies/header per the examples
      (ported in step 1); tests for Write expanded, Edit outcome,
      `summarizedBody` expanded, generic collapsed error hint, pending
      AskUserQuestion in `format events`, pending call under `full`.
      Criterion 6 pin: tests/sdk/ask-user-question.test.ts 4.1 asserts the
      session entry's `toolUseResult` equals the live `tool_use_result`
      (cited from entry-view `toolResultSummary` and file.ts
      `SessionMessageOnWire`). `npm run ready` green.
- [x] Review pass (reviewer pictl 0b6233c1), approved round 2. Round 1 applied: fold-run
      and compact-summary rebuild their hint text only when the hint
      changes (Text.setText drops its wrap cache); `toolResultsOfContent`
      attributes `toolUseResult` only when the message has exactly one
      tool_result block, malformed ones included; entry result headers take
      their error status from the classifier (same rule as the glyph);
      `UNKNOWN_TOOL_CALL` moved to entry-view and used for orphan entry
      results; tests for rebinding (fold, compact summary, local command,
      subagent), two-question pending ask, ANSI error styling, AskUserQuestion
      entry header, failure in a later/malformed result block.
- [ ] Implementation (not before explicit approval).
