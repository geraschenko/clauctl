# Spec: `clauctl format` — human/LLM-readable rendering of JSON output

> Status: **implemented.** Supersedes the `format` half of
> `docs/specs/convenience-commands.md` (`completion` remains there). Phase-4 item
> in `docs/specs/implementation-plan.md`. Tool call/result rendering and the
> `--tool-results` flag are superseded by `docs/specs/presentation-policy.md`
> (stage 1 removed `none` and `--max-error-lines`).

## SPEC (stable requirements)

### Problem

clauctl's message-carrying commands emit verbose JSON: `tail` emits JSONL of
`{snapshot: AgentState}` / `{event: SdkEvent}` records, and `get-messages`
emits the transcript segment as `SessionMessage`s. Neither is pleasant for a
human — or economical for an LLM — to read. `clauctl format` is a pure filter
(file arg or stdin, plain text to stdout) that renders them readably.

### Command surface

A `format` routemap with two subcommands (a third, `format tree`, rendering
`get-tree` output, is a later spec — see `docs/specs/format-tree.md`):

- **`clauctl format messages [file]`** — formats `get-messages` output (JSONL,
  one `SessionMessage` per line) and `get-entries` output (verbatim
  session-file entries). Emits **inferred change lines**: a model
  change detected from consecutive assistant entries' `.message.model`, and a
  permission-mode change deduped from verbatim `permission-mode` entries
  (which the CLI writes identically every turn).
- **`clauctl format events [file]`** — formats the `tail` stream. Same
  `SDKMessage` rendering; daemon-synthesized events (`userMessageQueued`,
  `userMessageDequeued`, `compactSent`, `interruptSent`, `controlApplied`,
  `contextChanged`) and the subscribe snapshot render as explicit one-line
  annotations.

Both: `[file]` optional, `-` or absent = stdin. Flags (shared):

- `--tool-results summary|none|full` (default `summary`)
- `--max-tool-arg-chars <num>` (default 120)
- `--max-error-lines <num>` (default 10)

Feeding `tail` output to `format messages` (or message-shaped input to
`format events`) fails with a `UsageError` pointing at the other subcommand.

### Scope changes to existing commands

- **`get-messages` and `get-entries` print JSONL** (one record per line)
  instead of a pretty-printed JSON array. The socket protocol is unchanged
  (response data stays a list); only the CLI printing changes.
- `tail` stays raw JSONL; its TODO about flipping to formatted-by-default (and
  `query` likewise) is a **later spec**.

### Rendering rules

pictl's `format messages` conventions, no ANSI/color ever — the formatter
generates no styling (the output is consumed by LLMs; color is noise); input
text passes through verbatim:

- `user` / `assistant` render **fully**: `== user ==` / `== assistant ==`
  headers, text verbatim, `[thinking]` marker (content elided),
  `[tool:Name key: value]` for tool calls (preferred keys `path`, `file_path`,
  `command`, `pattern`; else truncated JSON), records separated by blank lines.
- A `user` message whose content carries `tool_result` blocks renders those as
  `[Name:ok 12 lines, 340 bytes]` summaries (errors additionally show up to
  `--max-error-lines` of the result text; `full` shows everything; `none`
  drops them). The tool _name_ comes from the preceding assistant message's
  `tool_use` block with the matching id — the formatter memoizes id→name
  across the stream.
- `result` renders as a one-liner: subtype, num_turns, duration, cost.
- **Dropped entirely** (rendered as nothing): `stream_event` partials,
  `user` replay variants, `system/init`, `rate-limit` events. (Expect this
  list to grow; anything noisy-and-worthless gets demoted here.)
- **Every other `SDKMessage` variant** renders as a generic one-line
  annotation derived from its `type`/`subtype` fields — no per-variant
  renderers for the long tail.
- Inferred change lines (messages mode): `[model: old -> new]` **only on
  change**, not for the first assistant message; `[permission-mode: old ->
  new]` likewise (only reachable on verbatim `get-entries` input, since
  `getSessionMessages` filters those entries out).
- Unknown session-record types (`attachment`, `file-history-snapshot`, …) are
  skipped silently.
- Events mode extras: the snapshot (an `AgentState`) renders as a short
  header (activity, model, permission mode, session id, then one
  `[queued #N: text]` / `[delivered: text]` line per snapshot
  queued/delivered message — delivered prompts carry no ids).
  `userMessageQueued` → one-line truncated `[queued #N: text]`, but the full
  `SDKUserMessage` is remembered (snapshot `queuedMessages` seed the same
  store); `userMessageDequeued` → `[dequeued (turn|steer|append): #N, …]`
  followed by the **full user render** of each remembered message — the full
  text appears where it logically enters context, while the queued line
  preserves when it arrived. An id with no remembered message (shouldn't
  happen given the snapshot seed) degrades to the annotation alone.
  `compactSent` → `[compact sent]`, `interruptSent` → `[interrupt sent]`,
  `controlApplied` → `[control: set-model claude-opus-4-8]`-style one-liners
  derived from the mutation record.

### Example

`clauctl get-messages A | clauctl format messages`:

```
== user ==
Fix the failing test in src/foo.test.ts

== assistant ==
[thinking]
The assertion is stale after the rename.
[tool:Read file_path: src/foo.test.ts]

[Read:ok 42 lines, 1337 bytes]

[model: claude-fable-5 -> claude-opus-4-8]

== assistant ==
Renamed the symbol in the assertion; the test passes.
```

`clauctl tail A | clauctl format events` (excerpt):

```
[snapshot: idle, model claude-fable-5, permissions auto, session 28972c69]

[queued #3: rerun the tests and tell me whether the timeout in foo.test.ts is…]

[dequeued (turn): #3]
== user ==
rerun the tests and tell me whether the timeout in foo.test.ts is still
flaky, or whether the retry fixed it

== assistant ==
[tool:Bash command: npm test]

[Bash:ok 34 lines, 2101 bytes]

[result: success, 1 turn, 12.3s, $0.0421]
```

### Type design

New directory `src/format/` (a non-core part of the CLI, not part of the TUI;
importing from `src/tui/` is acceptable).

**`src/format/generated/text.ts`** — pictl's pure text helpers (`oneLine`,
`truncateText`, `countLines`, `extractTextContent`, `summarizeUnknown`,
`summarizeContentBlock`), synced from pictl by `scripts/sync-from-pictl.mjs`
(extended to support a second source/output directory pair), never edited here.

**`src/format/types.ts`**

```ts
export interface MessageFormatOptions {
  toolResults: "summary" | "none" | "full";
  maxToolArgChars: number;
  maxErrorLines: number;
}

/** One line of `format events` input: tail's framing. (`format messages`
 * input lines are core/session-file.ts SessionEntrys — a SessionMessage or a
 * verbatim session-file entry from get-entries. Lenient: unrecognized types
 * are skipped.) */
export type TailRecord = { snapshot: AgentState } | { event: SdkEvent };
```

**`src/core/generated/read-input.ts`** — pictl's format-agnostic input
plumbing (`readStdin`, `readInputFile`, `parseJsonInput`, `parseJsonlInput`).
The pictl extraction landed it in pictl's `src/core/` (see pictl's
`docs/specs/read-input-extraction.md`), so on the clauctl side it simply
joins the existing core `SHARED_FILES` sync set — sibling imports of
`targets.ts`/`util.ts`, no cross-directory rewriting.

```ts
export async function readInputFile(context: CommandContext, file: string | undefined): Promise<string>;
export function parseJsonlInput(input: string): readonly unknown[]; // UsageError with line number
```

**`src/format/input.ts`** — the clauctl-specific decoders:

```ts
export function parseSessionEntries(input: string): readonly SessionEntry[]; // {snapshot|event} shape → UsageError suggesting `format events`
export function parseTailRecords(input: string): readonly TailRecord[]; // typed shape → UsageError suggesting `format messages`
```

**`src/format/sdk-message.ts`** — shared `SDKMessage` rendering:

```ts
/** Mutable rendering context threaded through a whole stream: tool_use id →
 * tool name (results are named by their call), last-seen model /
 * permission mode (for inferred change lines). */
export interface FormatState {
  toolNames: Map<string, string>;
  /** Full text of queued prompts, rendered at their dequeue (events mode);
   * seeded from the snapshot's queuedMessages. */
  queuedMessages: Map<number, SDKUserMessage>;
  lastModel?: string;
  lastPermissionMode?: string;
}
export function newFormatState(): FormatState;

/** Render one SDK message; undefined = dropped. Calls
 * renderAssistant/toolResultsOf/userText from src/tui/sdk-render.ts. */
export function formatSdkMessage(message: SDKMessage, state: FormatState, options: MessageFormatOptions): string | undefined;
```

**`src/format/messages.ts`** — messages-mode change-line inference + driver:

```ts
/** Whole-input formatter for `format messages`; calls formatSdkMessage. */
export function formatSessionEntries(entries: readonly SessionEntry[], options: MessageFormatOptions): string;
```

**`src/format/events.ts`**

```ts
/** Whole-input formatter for `format events`; calls formatSdkMessage for
 * sdkMessage events, renders the snapshot header and daemon-event
 * annotations itself. */
export function formatTailRecords(records: readonly TailRecord[], options: MessageFormatOptions): string;
```

**`src/format/command.ts`**

```ts
// { format: RouteMap } — spread into app.ts routes like the other *Route exports.
export const formatRoute: { format: RouteMap<CommandContext> };
```

**Modified files:**

- `src/core/app.ts` — register `formatRoute`.
- `src/core/sdk-commands.ts` — `get-messages` gets its own `func` printing the
  response array as JSONL (leaves `bareRequestCommand`).
- `src/tui/sdk-render.ts` — header comment updated (shared by TUI and format);
  no code changes.
- `scripts/sync-from-pictl.mjs` — add `read-input.ts` to the core
  `SHARED_FILES` set; generalize to source/output directory pairs so a format
  set can sync `src/format/text.ts` → `src/format/generated/text.ts`
  (import-free, so no new import rewriting).
- pictl prerequisite: **done** — `readStdin`/`readInputFile`/`parseJsonInput`/
  `parseJsonlInput` live in pictl's `src/core/read-input.ts` (pictl's
  `docs/specs/read-input-extraction.md`).

### Success criteria

- `clauctl get-messages A | clauctl format messages` renders a real transcript
  per the rules above; `clauctl tail A | clauctl format events` renders a
  captured stream including queue/control annotations (v1 reads the whole
  input before emitting — see non-goals).
- `get-messages` output is JSONL; each line parses as a `SessionMessage`.
- Wrong-subcommand input fails with the cross-pointing `UsageError`.
- Unit tests cover: full user/assistant rendering, tool-result naming via the
  id→name map, all three `--tool-results` modes, error-result snippets,
  model-change inference (change vs. no change vs. first message),
  permission-mode dedup, dropped variants produce nothing, generic one-liner
  fallback, snapshot/queue/control annotations, and both UsageError paths.
- `node scripts/sync-from-pictl.mjs --check` passes.

### Non-goals

- `format tree` (waits for `get-tree`).
- Formatted-by-default `tail`/`query` (later spec; raw stays default).
- Formatting passthrough reads (`usage`, `supported-models`, …) — they stay JSON.
- Color/ANSI output, `--timestamps` (entries carry timestamps; easy later add).
- Streaming/incremental formatting — v1 reads the whole input, but the
  per-record `FormatState` design must not preclude a streaming caller later.

## IMPLEMENTATION IDEAS (evolving)

Derisk findings (empirical, from real session files and pictl source):

- `getSessionMessages` (backing `get-messages`) returns only
  `user | assistant | system` entries; the raw session file additionally has
  `permission-mode`, `mode`, `attachment`, `file-history-snapshot`,
  `last-prompt`, `ai-title`, `agent-name` entries. Those reach the formatter
  only via `get-entries` — hence lenient decoding.
- `permission-mode` entries are written unconditionally every turn (identical
  repeats, no uuid/timestamp) — rendering them requires dedupe-on-change.
- Every assistant entry carries `.message.model` — model-change inference.
- Thinking _level_ is not recorded in the transcript at all (only thinking
  blocks), so it is not inferable in messages mode; in events mode it is
  explicit via `controlApplied: set-max-thinking-tokens`.
- User/assistant/system entries carry `timestamp` — a `--timestamps` flag is
  feasible later.
- Strict pictl-style validators were considered and rejected: verbatim session
  entries drift with Anthropic's CLI versions, and `format` should not break
  on unknown fields/types.
- pictl's `text.ts` is import-free, so the sync-script port is mechanical.
- The `SDKMessage` union has ~35 variants; per-variant renderers for the long
  tail is over-implementation — the generic `type`/`subtype` one-liner covers
  them, and specific variants can be promoted (or demoted to dropped) later.
- A `SessionEntry` with type `user`/`assistant` narrows to `SDKMessage` by
  cast, the same narrowing `historyToSdkMessages` (sdk-render.ts) already
  performs — a `SessionMessage` carries every field the variant requires.

## WORK LOG

**Instructions**: Update this section during each work session. Add new tasks,
mark completed ones with [x], document decisions and problems encountered.

- 2026-07-14: Derisk discussion with Anton; all design decisions above
  approved (command shape, scope, rendering rules, type design, get-messages
  JSONL flip, text.ts via sync script). Spec written.
- 2026-07-14: Critique pass. Fixed `MessageDelivery` variants (turn|steer|
  append). Resolved the prompt-visibility question with Anton: prompts on the
  tail stream only appear as `userMessageQueued` events, so queued renders as
  a truncated one-liner and the full text renders at `userMessageDequeued` —
  where it logically enters context. `FormatState` gained `queuedMessages`.
- 2026-07-14: Review-comment resolutions: `completion` recorded as already
  implemented (synced `completion.ts`, registered in app.ts) in
  convenience-commands.md; `readInputFile`/`parseJsonlInput` will be synced
  exactly from pictl via a new pictl `src/format/read-input.ts` (pictl-side
  move is a prerequisite), leaving `src/format/input.ts` with only the
  clauctl-specific decoders.
- 2026-07-14: pictl extraction landed, in `src/core/read-input.ts` rather
  than `src/format/` — clauctl-side simplification: it joins the existing
  core sync set (`src/core/generated/read-input.ts`); the format sync set is
  just the import-free `text.ts`. Spec updated.
- 2026-07-15: Rebased the spec on the daemon reorganization merged from main:
  the subscribe response is now `AgentState` (agent-state.ts fold seed;
  `assistantState` → `activity`, snapshot `deliveredMessages` carry no ids)
  instead of the deleted `StateSnapshot`. `SdkEvent`, tail's `{snapshot}`/
  `{event}` framing, sdk-render.ts, get-messages, and the sync-script plan
  are unaffected.
- 2026-07-15: Implemented per the type design; presubmit green (177 tests).
  - [x] sync-from-pictl.mjs generalized to sync sets (source/output directory
        pairs, import rewriting scoped per set); core set gained
        `read-input.ts`; format set syncs `text.ts` →
        `src/format/generated/text.ts`.
  - [x] `src/format/{types,input,messages,events,command}.ts`; `formatRoute`
        registered in app.ts.
  - [x] `get-messages` prints JSONL (`sendRequest` split into
        `requestData` + printing wrapper); sdk-render.ts header notes format
        as a second consumer.
  - [x] Unit tests: messages.test.ts, events.test.ts, input.test.ts (the
        success-criteria list, minus a command-level `get-messages` JSONL test
        — its func needs a live daemon; the print loop is three lines);
        smoke-tested on a real 589-entry session file and synthetic tail
        input, where events output matched the spec example.
- 2026-07-15: Fresh-context reviewer round (pictl reviewer agent). Fixed:
  merged-bucket dequeues now blank-line-separate their full renders (only the
  first attaches to the annotation); `[control: …]` details are one-lined and
  truncated for primitive payloads too; `parseTailRecords` requires exactly
  one of `snapshot`/`event` with an object payload (a UsageError beats a
  renderer crash); a snapshot clears the remembered queue before reseeding;
  mixed user content (text alongside tool_result blocks) renders both. Doc
  fixes: `formatRoute` wrapper shape, "captured stream" wording, ANSI
  clarification, sdk-render header softened. Deferred: shallow validation of
  malformed known-type records (lenient means unknown _types_ may drift;
  malformed known types are invalid input — unlike pictl, whose strict
  decoders raise UsageError, here they may fail mid-render), and streaming
  output (already a non-goal).
- 2026-07-15: sync-from-pictl.mjs's default pictl location now derives from
  `git rev-parse --git-common-dir` (pictl sits next to the _main_ clauctl
  checkout), so the sync and presubmit work from git worktrees without
  `PICTL_DIR`; identical to `../pictl` in the canonical layout.
- 2026-07-15: Anton's review round (TDC comments in 946dc14). Fixed: the
  shared per-message renderer moved out of messages.ts into
  `src/format/sdk-message.ts` (messages.ts keeps only the messages-mode
  change-line inference and driver); annotation lines with embedded prompt
  text (queued/delivered/control) now build the full bracket content first
  and truncate that, so line width no longer varies with the id prefix;
  finished the snapshot→agentState naming sweep (test helper
  `snapshotRecord`, comments). Terminology questions resolved below. The
  streaming requirement (format must consume/emit a stream once tail/query
  default to formatted output) is captured in
  docs/follow-ups/formatted-tail-and-query.md alongside the `[cursor: uuid]` /
  `tail --since` follow-ups.
- 2026-07-16: Merged main (get-entries/get-tree/set-context). Resolutions:
  `get-entries` prints JSONL like `get-messages` (both via a new
  `jsonlRequestCommand` helper) since it is `format messages` input; the new
  `contextChanged` event renders via the same request-annotation logic as
  `controlApplied` (`formatControl` generalized to `requestAnnotation`);
  `SessionRecord` replaced by core/session-file.ts `SessionEntry` (decision
  below).

## Implementation-Time Decisions

- **`type` beats `snapshot`/`event` in input detection**: a real transcript's
  `file-history-snapshot` entry carries a top-level `snapshot` payload, which
  tripped the tail-shape heuristic. Genuine tail records never carry a
  top-level `type`, so `parseSessionEntries` accepts any record with a string
  `type` before checking the tail shape (found by smoke test, covered by a
  regression test).
- **Model inference lives in `formatSessionEntries`, not `formatSdkMessage`**:
  events mode shares `formatSdkMessage`, and the spec scopes inferred change
  lines to messages mode (events mode reports set-model explicitly via
  `controlApplied`). Keeping the inference in the messages-mode driver keeps
  the shared renderer mode-agnostic.
- **Snapshot renders as one chunk**: the header line plus its
  `[queued …]`/`[delivered …]` lines join with single newlines (one logical
  record), mirroring the dequeue annotation + full render, which also joins
  with single newlines per the spec example.
- **Queued/delivered one-liners truncate at a fixed 80 chars** (pictl's
  summary width), not `--max-tool-arg-chars` — that flag is about tool
  arguments; prompt summaries are a different knob nobody asked for yet.
- **Generic `[control: …]` renderer**: primitive-only mutation payloads print
  their values space-joined (`[control: set-model claude-opus-4-8]`); anything
  structured falls back to truncated one-line JSON. No per-mutation renderers
  for the same reason as the SDKMessage long tail.
- **`format messages` input is `SessionEntry`** (core/session-file.ts), not a
  format-local type: get-entries returns verbatim `SessionEntry[]`, so the
  formatter consumes the producer's type (Anton's call, replacing the earlier
  format-local `SessionRecord`). `SessionEntry` leaves `type` optional (a
  verbatim jsonl line guarantees nothing), but `parseSessionEntries` still
  requires a string `type` per line — that requirement is the pipe-swap and
  garbage detection, and every real session line carries one. `SessionMessage`
  was rejected for the name: it would collide with the SDK's stricter export
  (type restricted to user|assistant|system, `uuid` required) that
  sdk-render.ts already imports. `TailRecord` keeps its name: `TailEvent`
  would misname the `{snapshot}` arm, which is not an event.
- **The tail wire key stays `snapshot`**: it names the record's role in the
  stream (point-in-time state at subscribe), while `AgentState` names the
  payload's type — `{ snapshot: AgentState }` reads as "a snapshot of the
  agent state". The naming confusion Anton flagged was AgentState _values_
  called `snapshot` in format code, fixed by the agentState/formatState
  renames.
