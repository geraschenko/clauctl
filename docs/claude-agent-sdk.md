# How clauctl uses the Claude Agent SDK

Purpose: the empirical ground truths about `claude` and the
[Claude Agent SDK](https://docs.claude.com/en/api/agent-sdk/overview) that
clauctl's architecture is built on. Many of these are under-documented or
undocumented upstream; they were established by reading the SDK's shipped
type definitions and by direct experiment (see [`derisk/`](derisk/) for the
experiments), against `@anthropic-ai/claude-agent-sdk` 0.3.x in mid-2026 —
they are empirical, and SDK upgrades can invalidate them. If clauctl does
something in a roundabout way, the reason is usually on this page; what
clauctl does about each fact is in [`protocol.md`](protocol.md)
and the deep dives it links.

Each fact notes what pins it: a test under `tests/sdk/` that runs against
the live SDK, or a derisk experiment only (no regression test).

## The `claude` binary is the real authority

Both the TypeScript and Python SDKs are wrappers that **spawn the `claude` CLI**
and exchange newline-delimited JSON over its stdio (`--input-format stream-json
--output-format stream-json`). The TS SDK is the most current and complete
wrapper, and the only one that exposes the SDK's in-process callbacks (`hooks`,
`canUseTool`, in-process MCP servers) as live code.

The TS SDK is closed-source, but its "headers" are public: the `.d.ts` files
shipped inside the npm package (`@anthropic-ai/claude-agent-sdk/sdk.d.ts`)
are far ahead of the published docs. Treat `sdk.d.ts` (plus the bundled
`sdk.mjs` for behavior) as the ground-truth reference.

## Long-lived sessions = streaming-input mode

`query()` takes `prompt: string | AsyncIterable<SDKUserMessage>`. Passing an
`AsyncIterable` opens a long-lived session: the returned `Query` is an
`AsyncGenerator<SDKMessage>` that also carries control methods
(`interrupt()`, `setModel()`, `setPermissionMode()`, `setMcpServers()`, …).
clauctl's daemon uses this mode — it keeps the input iterable open and feeds
successive turns into the same warm process.

Stateless reconstruction is also available: `Options.resume` (a session id),
`forkSession`, and `resumeSessionAt` rebuild a session from its persisted
transcript in a fresh process. This is clauctl's revival recipe for dormant
agents.

## One programmatic connection, and no terminal

Claude does not allow simultaneous programmatic and interactive connections
to one session, and in programmatic mode there is no pty — `claude` emits
structured JSON, not terminal bytes.

Consequences: whoever holds the SDK connection is the _only_ party talking
to the agent (hence clauctl's daemon-owns-the-connection architecture), and
there is no stock `claude` TUI to attach to (hence clauctl's own TUI).

## An unset `permissionMode` lets the CLI choose

`query()` with `permissionMode` unset passes no `--permission-mode`, so the
CLI picks the starting mode as `claude -p` does: `permissions.defaultMode`
from the settings it loads, else `auto` where available (`default` on
third-party providers, with telemetry off, or on a fresh install). The
daemon leaves it unset, as native claude does, and its AgentState seed
reports no mode until init. Pinned by `tests/sdk/permission-mode.test.ts`.

## Session ids roll over in place

- `/clear` and `/new` start a genuinely fresh conversation **in the same OS
  process**: context is wiped and a new session id begins, but the same
  process keeps producing. No respawn is involved in a reset.
- A `system`/`init` message fires on **every turn**, so its presence means
  nothing by itself. A reset is detected by an `init` whose `session_id`
  **differs** from the current one — never by counting inits.
- Every prior session id keeps its own transcript and stays independently
  resumable.

This is why a clauctl agent id is not a session id: one agent spans a
sequence of session ids, tracked in `agent.json`, and why the socket has a
`sessionFileChanged` event.

The reset turn on the query stream: `conversation_reset` (old session id;
its `new_conversation_id` is **not** the new transcript id) → `init` with
the new id → the reset turn's `result`. So a prompt queued behind `/clear`
is dequeued after the rollover and its entry lands in the new file; the
reset command's own entry lands in the new file too, although it was
dequeued from the old session. For `/clear`, `conversation_reset` names
that command: `trigger: "clear"` and `user_message_uuid` = the uuid the
client stamped on the `/clear` message. Pinned by `tests/sdk/clear-session.test.ts`
(evidence: `derisk/clear-vs-session-experiment/`, exp4). If the
`new_conversation_id` assertion ever fails, the "wait for `init`" rollover
detection in the daemon can be revisited.

## Transcripts are files, and they are readable

Each session id has an append-only transcript JSONL at
`<claude-config-dir>/projects/<sanitized-cwd>/<session-id>.jsonl`, where
`<sanitized-cwd>` is the working directory with every non-alphanumeric
character replaced by `-`. Entries have uuids and parent uuids, forming a
tree; the conversation is a path through it.

Three quirks matter:

- **Repersisted duplicates.** The CLI sometimes rewrites entries it has
  already written (e.g. re-persisting dropped-from-context history around
  compaction), occasionally with mutated payloads
  ([`derisk/cli-history-repersistence/FINDINGS.md`](derisk/cli-history-repersistence/FINDINGS.md)).
  clauctl resolves a duplicated uuid in two deliberately different ways: for
  canonical display and streaming, the **first** occurrence supplies both
  position and content, so each entry is emitted exactly once; for
  reconstructing what claude will actually load, the loader oracle
  ([`src/loader-oracle/loaded-context.ts`](../src/loader-oracle/loaded-context.ts)) is
  **last**-wins, mirroring claude's own uuid-keyed loading. Pinned by
  experiment only.
- **Compact boundaries.** Compaction writes a `compact_boundary` entry that
  splices a summarized prefix out of the effective context. Reconstructing
  "what the model currently sees" means following boundary links, not just
  walking parent pointers. clauctl's context surgery (`set-context`) writes
  the same kind of boundary entry the CLI itself uses; the loading model it
  relies on is `derisk/compact-boundary-injection/FINDINGS.md`, pinned by
  `tests/sdk/compact-boundary-suite.test.ts`.
- **`getSessionMessages()` is not the context.** This module-level SDK
  function returns the user/assistant chain, but not attachment entries.
  [`session-views.md`](session-views.md) explains what clauctl reads
  instead; [`protocol.md`](protocol.md) has more details on
  why we don't use `getSessionMessages`.

The file is the durable record and the daemon follows it live; the query
stream is Claude's live view. Neither is complete and they are not
synchronized — the file lags the stream by a flush — which is the problem
[`stream-merging.md`](stream-merging.md) solves. The classification of which
stream carries which entry class lives there, pinned by
`tests/sdk/stream-classification.test.ts`.

## Reminder attachments are re-applied at request time

`batching_reminder_sent` and `secondary_reminder_sent` attachments
render to nothing as messages (their renderer is `() => []`, like
`already_read_file`), yet their text does reach the assistant. On a
request whose last real entry is a tool-result user message, the CLI
computes the reminder text afresh (gated on request-time state, so not
every such turn gets one), sends it as a transient attachment folded
after that message — a bare line, no `<system-reminder>` tags — and
persists a `*_reminder_sent` record with `clearAt: "next_user_message"`
as the last attachment before the reply. A second path (`keptReminders`,
behind a beta) re-applies persisted records: walking backwards over the
attachments trailing the last non-attachment entry, the latest record
per type contributes its `text`. Either way the record is cleared by any
later non-attachment entry, so a captured request that starts with a
new prompt never shows it. Survey of one long session (2026-09-30): 1005
records over 1477 tool-result turns, text identical throughout.

`format api-request` (`docs/specs/api-messages.md`) models the record
rule: a `*_reminder_sent` in the context's trailing attachment run
contributes its `text`; the same record with a later entry after it
renders nothing. The entry views' `·` glyph is entry-local and shows
for the record either way.

## The live stream omits user prompts

The SDK's message stream does not echo the user messages you feed in, and
prompts injected while a turn is running ("steering") appear in the file
only as a `queued_command` attachment. The CLI's prompt queue
(enqueue/dequeue/reorder) shows live only as `command_lifecycle` frames
(below), which name a stamped prompt's uuid and state without its text;
the daemon does not read them yet
([`follow-ups/queued-prompt-lifecycle-and-cancel.md`](follow-ups/queued-prompt-lifecycle-and-cancel.md)). A client that wants to
display the full conversation — including what was just typed — cannot get
it from the stream alone; the daemon models the queue itself
([`user-message-tracking.md`](user-message-tracking.md)). Pinned by
`tests/sdk/stream-classification.test.ts` (a stamped `SDKUserMessage.uuid`
becomes the file's user entry; a steer surfaces only as the attachment).

## Thinking arrives empty, or as a paraphrase of something else

A `thinking` block that opens a response carries a signature and no text,
on the stream and in the file alike: the assistant's reasoning is not
readable. A `thinking` block _with_ text, when there is one, follows the
empty one in the same response and holds a short paraphrase of what the
assistant wrote as a lead-in before its tool call; that response then has
no text block. It depends on the model: 30–55% of lead-ins arrive this way
on `fable-5-1`, `opus-5-5` and `fable-5-2`, and none on the models before
them; the assistant cannot tell which. A turn's final message always
arrived as verbatim text. Views split the two kinds by empty text
(`thinkingRedacted` in `src/view/element-view/element-level.ts`). Observed
in stored session files, not pinned by an SDK test:
[`derisk/thinking-visibility/`](derisk/thinking-visibility/README.md).

## The query stream carries frames the SDK does not declare

`SDKMessage` in `sdk.d.ts` is not everything a `Query` yields. Known
undeclared frames:

- `command_lifecycle`: `{ type, command_uuid, state, uuid, session_id }`,
  sent for every uuid-stamped submission. `command_uuid` is the stamped
  uuid; `state` runs `queued` → `started` → `completed`, or ends
  `cancelled` when a `now` prompt aborts its turn (`derisk/queued-batches/`)
  or, by `sdk.d.ts`'s account of the interrupt request, when an interrupt
  with `cancel_queued` withdraws it (believed; no test provokes it). Unstamped
  submissions produce none (`derisk/uuid-stamping/`).
- `system/ui_invalidate`: `{ type, subtype, event: "ui.render", uuid,
  session_id }`. By the CLI's own schema text it belongs to the mods UI
  engine: a render of a mod's surface went stale, and a client that draws
  mod surfaces should ask for it again. clauctl draws none and ignores
  the frame. First seen in `tests/sdk/amend-allow.test.ts` (2026-12-07).
- `system/permission_check_status`: `{ type, subtype, tool_use_id,
  agent_id?, status: "checking" | "done", uuid, session_id }`. By the
  CLI's own schema text (read in 2.1.337) it brackets a tool call's long
  wait on auto mode's safety check: `checking` once the call has waited
  about four seconds, `done` when that wait ends. clauctl draws nothing
  for it. First seen as an `unknown-frame` anomaly in a real session on
  2.1.332 (2026-12-09). Pinned by
  `tests/sdk/permission-check-status.test.ts`, where the shim delivers the
  classifier's verdict six seconds late.
- Six more `system` frames, pinned by
  `tests/sdk/undeclared-system-frames.test.ts`, which shows what provokes
  each. The TUI draws nothing for them yet; what it should show,
  `model_fallback` first, is in
  [`follow-ups/undeclared-frame-displays.md`](follow-ups/undeclared-frame-displays.md).
  `clauctl tail` prints each as a one-line annotation, as it does any
  `system` frame:
  - `model_fallback`: `{ trigger, original_model, fallback_model, content }`.
    The turn moved to the fallback model because the primary failed.
    The session file holds an entry with the same uuid.
  - `per_turn_effort_changed`: `{ per_turn_effort_active: false }`. The API
    refused per-turn effort.
  - `dev_intent`: `{ kind, trigger? }`. The assistant's tool use looks like
    iOS or Android work.
  - `vcs_state_changed`: `{ kind, cwd, branch? }`. A Bash call committed,
    pushed, merged or rebased.
  - `code_change_published`: `{ provider, url, repo, identifier, action? }`.
    A Bash call opened or touched a pull request.
  - `session_title_changed`: `{ title }`. The session's name, at startup
    and after a rename; it can precede `system/init`.

Nine more `system` subtypes are unpinned frames (`UnpinnedSystemFrame`):
the CLI's code can send them to a session clauctl hosts, and no SDK test
has provoked one. They are the mod-driven `ui_log`, `ui_toast`,
`ui_status`, `ui_placed`, `ui_panes`, `ui_scroll` and `ui_focus`, and
`session_metadata` and `feedback_draft_queued`. clauctl accepts one by
its subtype and reads nothing else of it, so that a user with a mod
gets no `unknown-frame` anomaly per frame. Ignoring these nine costs the user little: the most is a `ui_log` line a mod or the mods engine wrote. Two other subtypes that can arrive are left unknown on
purpose, because their arrival means the user is missing something and
the anomaly is the only sign of it: `peer_message_hold` (a message from
another session is held) and `model_consent_fallback` (the session
changed model).

Which of the CLI's other undeclared `system` subtypes can arrive, and why
most cannot: `derisk/undeclared-system-frames/FINDINGS.md`.

clauctl code types the stream as `SdkFrame`
(`src/core/protocol/sdk-frame.ts`): `SDKMessage` plus `UndeclaredSdkFrame`,
where each undeclared frame is declared, plus `UnpinnedSystemFrame`. Three
checks keep it true:

- `tests/sdk/harness.ts` `query`, the only way an SDK test starts the CLI
  (eslint), fails the test on a frame `knownSdkFrame` rejects. A new
  undeclared frame, or a new `system` subtype, fails the live run. So does
  an unpinned frame: the test that received it shows how to provoke it,
  and the frame is then declared with its fields.
- `stillUndeclared` in `sdk-frame.ts` fails typecheck when the SDK starts
  declaring a frame we declare ourselves.
- The tables `knownSdkFrame` reads are keyed by `SdkFrame`'s types, so a
  declared type missing from them fails typecheck.

A frame outside `SdkFrame` that reaches the daemon is passed on as an
`unknownSdkFrame` event, which no typed code reads, and reported as an
`unknown-frame` anomaly ([`stream-merging.md`](stream-merging.md),
"Anomalies").

## Queued prompts coalesce by run

When several prompts wait in the CLI's queue, the file records them by
placement: a prompt absorbed into a running turn (a "steer") is always its
own `queued_command` attachment, filed after the **last** `tool_result` of
the API response that issued the calls (the CLI delivers the steer with
that result) and before the next response's first assistant entry — a
response with parallel tool calls absorbs the steer only once all of its
results are in; an append (`shouldQuery: false`) is
always its own `user` entry; and within a same-priority bucket, a maximal
run of consecutive querying prompts becomes **one** `\n`-joined `user`
entry whose uuid is the run's **last** member (the other members' uuids
never reach the file); if any member has block-form content, the entry is
instead one block array — strings lifted to text blocks, arrays spliced,
no separator. The CLI dequeues one run per `result` and re-ranks the
queue at each: a higher-priority prompt accepted while a bucket is
mid-drain runs before the bucket's remaining runs. A `now` prompt is an
interrupt (`derisk/echoed-message-placement/FINDINGS.md`, priority
table): the aborted turn still ends
with a `result`, its `command_lifecycle` reports `cancelled`, and its
user entry stays in the file with no reply. This is the rule the daemon's
queue model
([`user-message-tracking.md`](user-message-tracking.md)) has to mirror.
Pinned by
`tests/sdk/queued-batches.test.ts`; evidence in
[`derisk/queued-batches/`](derisk/queued-batches/README.md).

## An interrupt aborts the turn, not the queue

`Query.interrupt()` and a `now` prompt abort only the running turn: every
prompt waiting in the queue survives and is dequeued after the aborted
`result` by the coalescing rule above (a `now` prompt runs first, a
prompt queued before it right after, unsteered; a `later` prompt runs at
once when it is the only one waiting). The interrupt receipt names the
survivors in `still_queued` — provided the CLI has acknowledged them:
an interrupt issued in the same tick as a push races the enqueue. A
`/command` sent with `now` interrupts and runs expanded like any
command. Pinned by `tests/sdk/interrupt-queue.test.ts`.

## Slash commands are turns of their own

A prompt whose string content, or **any text block** of whose block-form
content, starts with `/` is a command — built-in, custom, or unknown
alike — and is exempt from both rules above: pushed while a turn runs it
is never steered, and queued next to other prompts it is never merged (a
command between two texts of one bucket splits it into three runs). It
waits in the queue and runs as its own turn after the running turn's
`result`, expanded the way an interactive `/command` is: the text
becomes the `<command-name>` form in place — a block-form prompt keeps
its other blocks around the expanded one (an image block is additionally
written aside as an `isMeta` `[Image: source: …]` entry), while a lone
text block is written as string content; a built-in may
expand to its alias, `/cost` → `/usage`, and writes its `local_command`
stdout; a custom command adds an `isMeta` user entry with the expanded
prompt; an unknown one is forwarded to the model as a plain user entry
(`"/nonexistent"`, an `unknown_command_fallback` attachment, no
`local_command` output), and its lifecycle still completes. A plain text
that merely mentions a `/command` is an ordinary prompt, steered verbatim
and unexpanded. Which text block the CLI inspects when several could
qualify is untraced — clauctl never sends more than one text block.
`system/init.slash_commands` is not the predicate — it lists names
without the slash and omits `cost`, which the CLI runs anyway. Pinned by
`tests/sdk/steer-slash-command.test.ts` and
`tests/sdk/session-id-option.test.ts`.

## The session id may be chosen by the caller

`Options.sessionId` makes a fresh session use the caller's uuid: the
first `system/init` announces it. The session file does not exist until
the first turn is processed — absent while the process idles before its
first prompt and still absent at that turn's `init`; present at its
`result` — so a file follower started at spawn must wait for the file
without a deadline. Pinned by `tests/sdk/session-id-option.test.ts`.

## Hooks never reach the query stream

`hook_*` messages exist in `sdk.d.ts` but have never been observed on the
query stream or in the file; hooks run, and only their effects are visible.
Pinned by `tests/sdk/stream-classification.test.ts`.
