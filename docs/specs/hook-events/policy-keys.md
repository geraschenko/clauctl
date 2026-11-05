# Spec: hook events phase B — hook output elements and policy keys

> Status: **phase B of docs/specs/hook-events.md; done (implemented,
> reviewed and committed 2026-11-05).** Type design approved
> by Anton 2026-11-05; the approved usage sketch is
> docs/specs/hook-events/policy-keys.sketch.ts (the baseline:
> implementation makes it real, and how it moves shows where the design
> moved). Built against phase A's suite (tests/sdk/hook-events/).
>
> The user manages all git operations; implementing agents must not
> commit, stage, or otherwise mutate git state.

# SPEC

## Problem

Users register hooks clauctl never registers (IDE diagnostics, AGENTS.md
loaders, notifications, …). Their output lands in the session file as
`hook_*` attachments. Today clauctl models only `hook_additional_context`
(`HookAdditionalContext`, src/core/session/file.ts), keys it by its
call's `tool(name)`, and leaves every other hook output under
`attachment:<type>`, which the default hides. So a user can't hide a
diagnostics hook's contexts without hiding the tool, and hook errors and
system messages, which are addressed to the user, are hidden by default.

Phase A pinned what each hook output becomes. Phase B gives hook output
its own element, its own policy keys and default levels, and wires them
into the tree and the TUI.

## Definitions

- **Hook output:** a well-formed `hook_*` attachment of one of the six
  types phase A observed. Its **output kind**:

  | entry type                  | output kind | what it is                                                                                    |
  | --------------------------- | ----------- | --------------------------------------------------------------------------------------------- |
  | `hook_additional_context`   | `context`   | context handed to the agent                                                                   |
  | `hook_success`              | `stdout`    | any non-empty stdout                                                                          |
  | `hook_system_message`       | `message`   | a `systemMessage` for the user                                                                |
  | `hook_non_blocking_error`   | `error`     | a failed run that didn't block (exit 1; exit 2 on events that can't block, e.g. SessionStart) |
  | `hook_blocking_error`       | `blocked`   | exit 2 whose stderr goes to agent                                                             |
  | `hook_stopped_continuation` | `stopped`   | exit 2 that ends the turn                                                                     |

- **Allow feedback:** a `context` hook output whose text
  `allowFeedbackOf` (src/core/protocol/permission.ts) recognises: the
  text the user typed when approving a tool call, carried by clauctl's
  own PostToolUse and PostToolUseFailure hooks. A deny never produces
  one (its text is in the tool result).
- **Its call:** the tool call whose id is the hook output's `toolUseId`.
  Only tool events' outputs have one; the other `toolUseID` forms
  (`hook-<uuid>`, the event name, a bare uuid) never name a call.

## Success criteria

1. `--show` accepts `hook:<Event|*>:<output|*>=<level>`, where `<Event>`
   is one of the SDK's `HOOK_EVENTS` and `<output>` an output kind, and
   `allow-feedback=<level>`. Any other `hook:` string is a UsageError
   naming the accepted values. `POLICY_SYNTAX_HELP` lists both.
2. A hook output's level is its key's: `allowFeedback` for allow
   feedback, otherwise `hook{event: hookEvent, output}`. Among rules of
   one source, the one fixing more parameters wins; equals: the last.
   Across sources the last source with a match wins, as today.
3. A hook output whose call is hidden is hidden, whatever its own key
   says (allow feedback included).
4. Defaults:
   - default preset: `message`, `error`, `blocked`, `stopped` collapsed
     (by `*`); `context` and `stdout` hidden; allow feedback expanded;
   - conversation preset: every hook output hidden (by `*`; allow
     feedback too, since conversation hides its tools);
   - all: unchanged (`*` collapsed).
5. The tree (`clauctl tree`, `format entries`) and the TUI level and
   render every hook output through `elementLevel` and `elementView`,
   except the TUI's contexts: until step 5 of
   docs/specs/presentation-policy/elements-as-data.md they stay as today
   (strings under their tool component, drawn at the tool's level, and
   dropped when the call is unknown), so `hook:*:context` and
   `allow-feedback` rules don't reach them in the TUI.
6. A malformed `hook_*` attachment, and a `hook_*` type phase A never
   observed (`hook_cancelled`, …), stays an `AttachmentElement` under
   `attachment:<type>`.
7. `KindPattern` has one variant per parameterized kind. For every
   `ElementKind` that exists today, every existing `--show` string and
   preset gives the same level as before. The intended exceptions are the
   reclassified entries (Behaviour changes): `attachment:hook_*` no longer
   matches a well-formed hook output, and `tool:<Name>` no longer levels
   the tree's hook contexts.
8. `CALL_HOOK_EVENTS` (src/core/session/hook-output.ts) lists the events
   whose hook output always names an earlier call: PreToolUse,
   PostToolUse, PostToolUseFailure. Every other event's never does. Its keeper is the
   suite's projection (tests/sdk/hook-events/timeline.ts): a hook entry
   line carries an anomaly marker when its event is in the list and its
   `toolUseID` is not the id of an earlier `tool_use` in the same
   transcript, or its event is not in the list and its `toolUseID` is
   one (Anton: a hook output naming a call follows it), so an SDK bump
   that breaks the split shows as a `+` line in the generated diffs. `POLICY_SYNTAX_HELP` derives a sentence
   from it ("PreToolUse, PostToolUse and PostToolUseFailure output
   belongs to its call: hidden when the call is hidden"), and the
   suite's README gains a "Which outputs name a call" paragraph.

## Behaviour changes

- **Tree:** a non-feedback hook context was at its call's `tool(name)`
  level (Bash: collapsed); now it is hidden by default. Hook system
  messages and errors were hidden (`attachment:*`); now collapsed. Allow
  feedback was at its call's level; now expanded (hidden with a hidden
  call).
- **TUI:** hook system messages and errors now show collapsed as
  standalone attachments; `--show hook:…` applies to them. Contexts are
  unchanged (under their tool).
- **`--show attachment:hook_<type>`** no longer matches a well-formed
  hook output (it is a `hook:` kind now); it still matches a malformed
  or unobserved one.
- **`--show tool:<Name>`** no longer governs that tool's hook contexts
  in the tree; `hook:…` does, and a hidden tool still hides them.

## Type design

policy-keys.sketch.ts holds the type design: every new and changed type
and signature, at its call sites. This section adds only what its code
doesn't show.

- **Removed:** `HookAdditionalContext` and `hookAdditionalContext`
  (src/core/session/file.ts, replaced by hook-output.ts);
  `HookAdditionalContextElement`; `KindPattern`'s `exact` and `family`
  variants; the tree's `attachmentKind`; `AttachmentComponent`'s
  `attachmentType`; hook-context-element-view.ts,
  attachment-view/hook-success.ts and
  attachment-view/hook-additional-context.ts, and the registry's
  `hook_success` and `hook_additional_context` entries (a malformed one
  takes the default attachment view); `hookContextText` (folded into
  `isAllowFeedback` and `hookOutputBlock`).
- **Renamed:** `ToolElement.hookContexts` → `hookOutputs`;
  `hookContextBlock` → `hookOutputBlock`; `ToolExecutionComponent`'s
  `toolName` and `args` → `readonly call: ToolCall`, its constructor
  taking `(call: ToolCall, cwd: string | undefined)`;
  `Transcript.attachHookContext(hookOutput: HookOutput, content: readonly
  string[], uuid)` (the context's lines narrowed by the caller);
  `KIND_BY_SHOW_STRING`'s values → `PlainElementKind`; every `kind: ElementKind`
  parameter phase B touches → `elementKind` (`kind` names discriminant
  fields).
- **Specificity:** `any` 0; any other pattern 1 plus the parameters it
  fixes. A pattern only competes with patterns matching the same kind;
  ties go to the last rule (`hook:*:error` and `hook:PostToolUse:*` tie
  at 2).
- **`--show`:** `<event>` is checked against the SDK's `HOOK_EVENTS` (a
  typo is a UsageError, not a rule that never matches).
- **`elementLevel`'s hidden-call rule** returns the call's own level, a
  `Level`, since format events' `Level` excludes hidden. A hook output
  never rises; a `tool` element still rises when it absorbs allow
  feedback or its message stopped abnormally.
- **`elementKind`** is exported because the tree's `elementsBody` levels
  by kind until step 4 (sketch F6).
- **`hook_blocking_error`'s** wire payload nests
  (`{blockingError: {blockingError, command}}`); `hookOutputOf` flattens
  it.
- **`renderHookOutput`:**
  - collapsed and expanded: the output's full text as one block
    (`hookOutputBlock`), with no header, as `renderHookContext` does
    today; the tree cuts it at collapsed except allow feedback
    (`isConversation`). `wireTexts` stays on the element and is not
    shown (it repeats the text in the CLI's wrapper). The text per
    output kind, its label first:
    - `context`: `hookContextDisplayText` (allow feedback as typed,
      else `<hookName>: <lines>`);
    - `stdout`: `<hookName>: <content>` (its raw stdout when `content`
      is ""), then stderr when non-empty;
    - `message`: `<hookName>: <content>`;
    - `error`: `<hookName> error (exit N): <stderr>`, then stdout when
      non-empty;
    - `blocked`: `<hookName> blocked: <blockingError>`;
    - `stopped`: `<hookName> stopped: <message>`;
  - one-line: that text, unstyled, cut to one line (`oneLinePrefix`);
    no styling, so the cut never measures an escape;
  - stderr lines in the block (and `blocked`'s `blockingError`, exit-2
    stderr; Anton) are styled `style.error`, each line on its own (the TUI splits block text into lines); the tree and
    `format` pass `PLAIN_STYLE`. `command` and `durationMs` are carried,
    not shown;
  - coalesced: a clause of kind `hook{event, output}`
    (`PostToolUse context`, `2×PostToolUse context`).
- **`CALL_HOOK_EVENTS: ReadonlySet<HookEvent>`** (hook-output.ts; the
  SDK's `HookEvent` type), its doc comment naming timeline.ts as keeper
  (criterion 8). No `--show` group for these events.
- **`AttachmentComponent`**'s rendering is a `TextRendering`, whose
  header is undefined at collapsed and expanded: `computeLines` draws
  the header only when present.
- **`transcriptLevel`**'s switch gains `hook` and `allowFeedback`, at the
  policy's level (no toggle).

## Data flow

1. A session entry's `hook_*` attachment → `hookOutputOf(payload)` (undefined
   → `AttachmentElement`).
2. `attachmentElement` adds the call (`callOf(toolUseId)`) and the
   entry's `wireTexts` → `HookOutputElement`.
3. `elementLevel(element, levelOf)`: hidden with a hidden call;
   otherwise `levelOf(elementKind(element))`.
4. `elementView.render` → `renderHookOutput` at that level.

The tree runs 1–4 per attachment entry; the TUI runs 1–2 per entry, 3 on
every level change, 4 on render. `format` builds no hook outputs.

## Cost

None at runtime that matters: two parses per shown attachment entry
per render pass in the tree (`shown`, then `render`; `attachmentKind`
parses hook contexts the same way today). Review effort
concentrates on the `KindPattern` reshape (every preset and `--show`
string must keep its level) and the hidden-call rule.

## Edge cases

- A hook output naming a call the input never showed (the call's entry
  missing): `call` undefined, its own key decides.
- A `stdout` with empty `content` (JSON stdout): its own element under
  `hook:<Event>:stdout`, hidden by default; shows the raw stdout.
- A hook output of a subagent: filed in the subagent's transcript;
  levelled like any other.
- An event the SDK adds later: `hook:*:<output>` and `hook:*:*` cover
  it; `hook:<NewEvent>:…` is accepted once the SDK lists it.
- A TUI run of coalesced hook outputs alone still offers "ctrl+o to
  expand", which doesn't expand them; step 5 of
  docs/specs/presentation-policy/elements-as-data.md owns the fix.

## Non-goals

- Hook frames (`hook_started`, `hook_response`, `informational`): the
  live UI's input, step 5's.
- Hook output in `format` (attachments are not message records).
- `hook_*` types phase A never observed (criterion 6).
- Step 5's questions: how a TUI tool's level combines with its
  non-feedback hook outputs' levels; where the TUI shows hook output
  whose call is unknown.
- PreCompact/PostCompact output, which lands in `/compact`'s
  `<local-command-stdout>` user entry, not a hook entry.

# IMPLEMENTATION IDEAS

- Phase A findings this design rests on (tests/sdk/hook-events/generated/):
  - `hookName` is `<event>:<matched value>` except on a non-tool event's
    `hook_additional_context` (`SessionStart` beside its `hook_success`'s
    `SessionStart:startup`), so the key reads `hookEvent`; views show
    `hookName`.
  - `hookName` names the matcher, not the hook: two hooks on
    `PostToolUse:Edit` share it. Only `stdout`, `error` and `blocked`
    entries name the hook's `command` (`stdout` and exit-1 `error` its
    `durationMs` too); FINDINGS.md, "Which entries name the hook's
    `command` and `durationMs`", pinned by the suite's transcript lines.
  - Only SessionStart's, UserPromptSubmit's and UserPromptExpansion's
    `hook_success` reach the agent (`<hookName> hook success: …`); tool
    events' stdout is filed but not sent (`wireTexts` undefined).
    PostModelSwitch's plain stdout becomes a `hook_additional_context`.
  - A JSON stdout writes a `hook_success` with `content: ""` beside the
    entries its fields produce.
- Tests: hook-output.test.ts with one wire payload per kind copied from
  the suite's literals, plus malformed ones; policy.test.ts for the
  specificity table and ties; show-arg tests for the new strings and
  UsageErrors; element-level tests for the hidden-call rule; tree and
  TUI tests for one hook message shown collapsed; a tree test for one
  context hidden by default, and a TUI test that a context still draws
  under its tool (criterion 5); a renderHookOutput test of a multi-line
  stderr at a narrow width (one-line cut unstyled, each block line
  styled).

# WORK LOG

**Instructions**: Update this section during each work session. Add new tasks, mark completed ones with [x], document decisions and problems encountered.

- [x] 2026-11-04/05: derisk with Anton; type design and usage sketch
      approved 2026-11-05.
- [x] 2026-11-05: reviewer 6628ef33 round 1 (findings in
      /tmp/phaseB-review-1.md); forced fixes applied (TUI TextRendering
      header, TUI context exemption in criterion 5, `error` by entry type,
      criterion 7 narrowed, F1/Cost two parses, implicit signatures,
      call-id membership check). Anton's decisions:
  - `command`/`durationMs`: keep them. FINDINGS.md lists them only for
    `hook_success`; the projection omits them everywhere, so which types
    carry them is unpinned (and `hook_additional_context`'s `content` is
    an array, possibly merged across hooks). Proposed (awaiting Anton):
    Task 0 makes timeline.ts keep them, normalized (`<hook-command>`,
    `<ms>`), regenerates, and HookOutput types them per variant from the
    evidence.
  - Body per kind (SPEC once written in): context its lines; stdout
    `content` (or raw stdout) then stderr when non-empty; message
    `content`; error stderr then stdout when non-empty; blocked
    `blockingError`; stopped `message`. stderr (and `blockingError`)
    renders red (Anton).
  - The TUI's `ctrl+o to expand` hint on a run of only coalesced hook
    outputs is a step 5 known limitation (Anton: step 5 fixes it).
  - Task 0 done (Anton approved the suite change): timeline.ts keeps
    `command` and `durationMs` (`<ms>`); literals regenerated. Result in
    FINDINGS.md ("Which entries name the hook's `command`…"): stdout
    both; error `command`, `durationMs` on exit 1 only; blocked
    `command`; context, message, stopped neither. Anton approved the
    typing: those fields on those variants, error's
    `durationMs: number | undefined`.
  - stderr red: Anton chose a `Style` parameter on `renderHookOutput`
    (over a `"stderr"` ViewBlock kind). The tree and `format` pass
    PLAIN_STYLE, so `truncateText` (not ANSI-aware) never sees an
    escape. Consequences written into the sketch: `renderHookOutput`
    takes `presentationContext` (style and maxChars, like
    userTurnPartView), `hookOutputBlock` takes `style`, and stderr is
    styled per line (the TUI's AttachmentComponent splits block text and
    wraps each line in grey).
  - 2026-11-05: decisions above written into the SPEC and sketch.
- [x] Task 0: timeline.ts keeps hook entries' `command` and
      `durationMs`; literals regenerated; `npm run test:sdk` green
      (steer-parallel-tools' one failure passed on rerun).
- [x] Reviewer rounds 2-3 (/tmp/phaseB-review-2.md, -3.md): forced
      fixes: every hook output block carries its label (collapsed has no
      header), one-line cut from the unstyled text, the sketch's
      `attachHookContext` call, tests paragraph (context hidden is
      tree-only). Reviewer approved; archived.
- [x] Anton's approval to implement (2026-11-05).
- [x] Task 1: `KindPattern` reshape and the `elementKind` renames (no
      behaviour change: policy tests keep every level assertion; only
      pattern object shapes change). 2026-11-05: done; `PlainElementKind`
      excludes only tool and attachment until Task 2 adds hook;
      parseShow's kind-string test now pins patterns per variant
      (`tool:*` → `name: undefined`). npm test green.
- [x] Task 2: `hookOutputOf`, `HookOutputElement`, `ElementKind`'s hook
      and allowFeedback, `--show` syntax, presets, `elementLevel`,
      `renderHookOutput`. 2026-11-05: done with tests (hook-output.test.ts;
      policy parse, UsageErrors, specificity ties, defaults; element-level;
      element-view incl. multi-line stderr). The tree and TUI still read
      file.ts's old parser until Tasks 3-4.
- [x] Task 3: the tree's attachment entry view on `attachmentElement`.
      2026-11-05: done; hook-success.ts and hook-additional-context.ts
      removed with their registry entries. Their tests moved:
      label/allow-feedback one-lines to element-view.test.ts, the
      surrogate-pair bound to the oneLinePrefix test; shown-entry.test.ts
      gains the `hook:` key. Nothing fills `ToolElement.hookOutputs` yet
      (no builder ever filled `hookContexts`; the TUI keeps its own list
      until step 5, sketch F4). tsc and npm test green.
- [x] Task 4: the TUI's `AttachmentComponent` and transcript.
      2026-11-05: done; `ToolExecutionComponent(call, cwd)`; transcript
      `levelOf(element)` via elementLevel. file.ts's old parser removed;
      its malformed-payload TODO moved onto `hookOutputOf`;
      tests/sdk/amend-allow.test.ts reads contexts through `hookOutputOf`
      (needs the live run in Task 5). Spec tests added: TUI hook message
      collapsed, TUI non-feedback context under its tool; tree defaults
      (message shown, context hidden). tsc and npm test green.
- [x] Task 5: `CALL_HOOK_EVENTS`, its help sentence, timeline.ts's
      marker and the README paragraph; regenerate
      (`npm run test:sdk:update-hook-literals`, expecting no diff) and run
      `npm run test:sdk`. 2026-11-05: code and README done; regeneration
      gave no diff and no ANOMALY line; `npm run test:sdk` green (186
      pass, amend-allow included).
- [x] Task 6: update docs/specs/hook-events.md (phase B) and
      elements-as-data.md's Open section and `elementLevel` doc.
      2026-11-05: done; see the Tension on elements-as-data's remaining
      old names.
- [x] Critical review (spec skill's review.md). 2026-11-05: a
      fresh-context sub-agent reviewed it. Fixed:
      - `elementLevel`'s doc no longer says it only raises (the hidden-call
      rule lowers);
      - hook-events.md's allow-feedback bullet: it takes its own key and
      never rises;
      - an element-level test where the tool and the hook kind get
      different levels;
      - `HOOK_OUTPUT_KINDS` moved to hook-output.ts with a completeness
      check;
      - `AttachmentContent` shared from entry-content.ts;
      - renamed `parsed` → `attachmentHookOutput`, `nested` →
      `wireBlockingError`, `Transcript.levelOf` → `attachmentLevel`,
      `callIds` → `toolUseIdSet`, show-arg's `value` → `patternName`,
      renderHookOutput's `name` → `clauseName`, `isEvent`/`isOutput` →
      `isEventOrAny`/`isOutputOrAny`;
      - `stderrPart` instead of a bare `true`; a label drops its trailing
      space when its text is empty;
      - the en-GB reason is now in a comment;
      - hook-output.ts's keeper names output-kinds.test.ts;
      - a duplicate doc line, a stale test name, and stale comments in
      transcript.ts and show-arg.ts;
      - shown-entry.test.ts's `kindName` is an exhaustive switch;
      - amend-allow asserts on `.output` instead of rebuilding the old
      shape;
      - new tests: `attachmentElement`, plus error (with stdout and with
      empty stderr), blocked and stopped one-lines.

      `npm run ready` found an import cycle (element-view.ts ↔
      hook-output-element-view.ts); see Implementation-Time Decisions.
      Rejected:
      - narrowing `callAnomaly`'s arguments to drop its
        `ReadonlySet<unknown>` alias: `CALL_HOOK_EVENTS.has` still wants a
        `HookEvent`, and the wire gives a string;
      - a named alias for `HookOutputElement | AttachmentElement`: its
        three uses sit in two files and read clearly as written.

      The decisions are under Tensions.
- [x] Anton's review (commit c3626f7, TDC comments): resolutions under
      Implementation-Time Decisions; open questions under Tensions.
      Literals regenerated with the single-pass check: no diff, no
      ANOMALY.
- [x] Malformed hook output as a Result (approved): `hookOutputOf`
      returns `Result<HookOutput | undefined, MalformedHookOutput>`
      (`{type, reason}`; undefined for a non-hook or unobserved type);
      `AttachmentElement.malformedHookOutput`; the attachment's header
      marked in `style.warning`. Then `npm run ready`, `npm run test:sdk`
      (amend-allow uses it).
      2026-11-05: done; the mark reads `[malformed <type>, expected
      <fields>]` before the header; `npm run ready` green (1126).

## Implementation-Time Decisions

- **Task 1 before the stubs.** implement.md puts compiling stubs first;
  the approved task order lands the KindPattern reshape first as its own
  no-behaviour-change step. Task 2 opens by stubbing every remaining
  sketch type and signature, so the stubs-first rule holds for the new
  types.
- **`attachmentElement` lives in element-builders.ts**, beside the other
  element builders and exported from src/view/element/, not in the
  tree's attachment-view.ts where the sketch drafts it: the TUI
  transcript calls it too (Task 4).
- **The anomaly marker's wording** (criterion 8 left it open): a hook
  entry line ends `ANOMALY: names no call` (a call event whose
  `toolUseID` is no earlier `tool_use`) or `ANOMALY: names a call`
  (any other event's that is one), in one pass over the transcript.
- **`renderHookOutput(element, level, style, maxChars)`**, not the
  sketch's `presentationContext`: importing `PresentationContext` from
  element-view.ts closed an import cycle (dependency-cruiser's
  `no-circular`). Its sibling views likewise take `style` as a
  parameter. The sketch is updated.
- **`HOOK_OUTPUT_KINDS` lives in hook-output.ts**, beside
  `HookOutputKind`, with a compile-time check that it lists every kind;
  show-arg.ts imports it.
- **The help sentence's list** uses `Intl.ListFormat("en-GB")`, which
  gives the criterion's wording without an Oxford comma; the repo had no
  list helper.

- **Resolved with Anton (implementation review, 2026-11-05):**
  - The anomaly check is one pass; a call hook entry must name an
    earlier `tool_use` (criterion 8 reworded; a hook output naming a call
    follows it).
  - `command`, `exitCode` and `durationMs` stay required.
  - Collapsed shows a hook output's first 5 lines, then `… +N lines`
    (the wording style.ts names for truncation); allow feedback is never
    cut. Expanded shows all.
  - `blocked`'s `blockingError` renders red like stderr.
  - `hookOutput` → `hookOutputOf`; presets.ts `hookRule` →
    `anyEventHook`.
  - `POLICY_SYNTAX_HELP` lists the output words.
  - The tree's attachment entry view levels its one element with
    `elementLevel` itself, so it no longer relies on `levelOf(elementKind)`
    agreeing with it.
  - No styling assumption in entry views: `EntryView.render` and
    `entryRendering` take a `PresentationContext` (`style`, `maxChars`)
    instead of `maxChars`, and `TreeLineOptions` gains `style`. Each sink
    picks the style: `clauctl tree`, `format entries` and the TUI's tree
    selector pass `PLAIN_STYLE` today.
  - elements-as-data.md's old names stay; no rewrite.
  - `HookOutputPayload` → `HookOutputDetail`, field `output` → `detail`
    (Anton: it is a discriminated union, so no flattening).
  - hook-context.ts → hook-output-block.ts; `hookOutputText(hookOutput,
    style)` is the core and `hookOutputBlock` wraps it, so one-line
    passes PLAIN_STYLE visibly.
  - The TUI keeps only contexts under their tool until step 5.
  - The TODO on `hookOutputOf` is approved as proposed:
    `Result<HookOutput | undefined, MalformedHookOutput>`,
    `AttachmentElement.malformedHookOutput`, a `style.warning` mark.

## Tensions

- **Allow feedback's coalesced clause** has kind `hook{PostToolUse,
  context}`, while its policy key is `allowFeedback`. It shows only
  under an explicit `allow-feedback=coalesced`, and then it merges into
  "2×PostToolUse context". Low priority. Anton, 2026-11-05: left as is.
