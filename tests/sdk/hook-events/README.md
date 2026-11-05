# Hook-events SDK suite

What each kind of hook output becomes under the SDK: which session
entries the CLI writes, what text reaches the agent, and which frames
stream. Phase B of docs/specs/hook-events.md chooses presentation policy
against this behaviour; the suite fails when an SDK bump changes it.
Every session runs against the answering shim, so it costs nothing.

## The hook model

- **When hooks run.** The CLI runs each command hook at its point in
  the session's lifecycle and awaits most of them: a tool runs only
  after its PreToolUse hook exits. A few run beside other work, so
  their order varies between runs:
  - the hook chains of parallel tool calls;
  - PermissionRequest beside the `canUseTool` decision;
  - PostModelSwitch beside the next prompt's UserPromptSubmit.
- **Frames** (the SDK stream, `includeHookEvents: true`): some events'
  hook runs stream `hook_started` when they launch and `hook_response`
  (stdout, stderr, exit code, outcome) when they exit, with the same
  `hook_id`. The references pin which events do; at this SDK version
  these stream no `hook_started`/`hook_response` frames: ConfigChange, Elicitation, ElicitationResult,
  FileChanged, InstructionsLoaded, Notification, PreCompact,
  PostCompact, SessionEnd, StopFailure, WorktreeCreate. A
  `systemMessage` streams an `informational` frame for some events
  (output-kinds.test.ts shows which). Frames are what a live UI sees;
  they carry no session entry.
- **Session entries:** the CLI turns a hook's output into `hook_*`
  attachments (`hook_success`, `hook_additional_context`,
  `hook_system_message`, `hook_non_blocking_error`). Each sits where the
  output joins the conversation; PostToolUse's sits after its tool
  result. A subagent's own hooks are filed in its transcript.
- **What the agent sees:** the CLI renders those entries into later API
  requests, as a `<system-reminder>`, a system block, or inside a tool
  result.

docs/derisk/hook-events/FINDINGS.md records how this was found.

## What a test is

A test is a **case** (cases.ts): a scenario, plus what the test pins of
its run.

1. **The scenario** (scenarios.ts) is a scripted session:
   - a scratch cwd and its setup;
   - prompts, each with an optional `before` (a settings rewrite,
     `setModel`, …);
   - the shim's scripted replies (the tool calls the "model" makes);
   - an output mode and the events answered in it.
2. **The run** (run.ts, `runHookScenario`) registers hook.ts as a
   command hook on every event. hook.ts logs every call and answers, in
   the mode, the first call per key (event plus tool use id) of the
   answered events:

   | mode               | the hook                                  |
   | ------------------ | ----------------------------------------- |
   | additional-context | returns `additionalContext` `CTX-<Event>` |
   | stdout             | prints `OUT-<Event>`                      |
   | system-message     | returns `systemMessage` `SYS-<Event>`     |
   | exit1              | exits 1 with stderr `ERR1-<Event>`        |
   | exit2              | exits 2 with stderr `ERR2-<Event>`        |

   The tags (`CTX-PostToolUse`, …) let a projection find hook text
   wherever it lands. Exceptions:
   - The key is the event plus the call's tool use id, or else the
     agent id.
   - additional-context outputs nothing on an event whose output type
     (sdk.d.ts) declares no `additionalContext` (`ADDITIONAL_CONTEXT_EVENTS`,
     keyed by that type): StopFailure's
     additional-context run is a run with no output.
   - Unanswered calls get two fixtures: SessionStart returns
     `watchPaths` when `watched.txt` exists (FileChanged), and
     WorktreeCreate prints its worktree path, which the CLI needs. In
     stdout mode WorktreeCreate prints that path too, not a tag.
3. **The projection** (timeline.ts, `hookRunTimelines`) turns the run
   into normalized lines, a `HookRunTimelines`.
4. **The comparison:** the test compares the projection, or its diff
   from a reference, with a literal that update-literals.ts generated.

## Reading a `HookRunTimelines`

generated/references.ts holds full ones. The common session's is the one to read
first. Its sections:

- `promptOutcomes`: per prompt, whether its `before` ran or was
  rejected, and whether its turn ended with a `result` or a `timeout`;
- `sessionError`: what the session threw, if anything;
- `calledEvents`: the events hook.ts was called on, sorted (which
  events fired);
- `transcript`: the main session file, one line per entry it keeps:
  - `user <text>`;
  - `assistant text <text>`, `assistant tool_use <id> <name>`;
  - `tool_result <id> ok|error <text>`;
  - `compact_boundary`;
  - `<attachment type> <hookName> <hookEvent> <toolUseID> <payload>`,
    followed by an `ANOMALY` marker when the entry breaks the call
    split (see "Which outputs name a call" below);
- `subagentTranscripts`: the same, per subagent;
- `requests`: per API request (main agent, subagent and the CLI's own),
  the tagged lines it carries beyond any earlier request of any of them,
  each with its
  carrier: `system`, `system-block`, `reminder`, `user` or
  `tool_result`. This shows when a line first reaches any request; it
  shows neither a line dropped from a later request nor a second
  recipient of the same line;
- `frames`: per turn, one line per hook run (`hook <event> <name>
  <outcome> <exit code> <stdout> <stderr> <output>`), plus
  `informational`, `permission_denied`, a tagged `user` frame, and the
  turn's `result` last.
  - The lines are sorted, since concurrent hooks stream in either order.
  - The transcript pins the order of hooks that write entries; the
    order of frame-only hooks within a turn isn't pinned.

Run-specific values are normalized: `<cwd>`, `<config>`, `<hook-log>`,
`<hook-command>`, `<project-key>`, `<uuid>`, `<agent-id>`, `<ms>`. Text
holding a newline, or empty, is JSON-quoted. Every uuid becomes the same
`<uuid>`, so which entries share a synthetic id isn't pinned; tool use
ids (`toolu_…`, chosen by the scripted replies) are.

### Which outputs name a call

A PreToolUse, PostToolUse or PostToolUseFailure hook entry's `toolUseID`
is the id of a `tool_use` in the same transcript; every other event's
names no `tool_use`. clauctl relies on this
split: `CALL_HOOK_EVENTS` (src/core/session/hook-output.ts) lists those
three events, and a hook output whose call is hidden is hidden. The
transcript projection keeps the split by marking any hook entry that
breaks it with `ANOMALY: names no call` (a call event's entry naming no
earlier `tool_use`) or `ANOMALY: names a call`,
so an SDK bump that changes the split shows up as a `+` line in the
generated diffs.

## References and diffs

A **reference** is a scenario run with `answeredEvents: []`: every hook
the scenario triggers is logged, and none outputs anything except
hook.ts's two fixtures (SessionStart's `watchPaths` when `watched.txt` exists, and
WorktreeCreate's worktree path). The common session and
each trigger have one (generated/references.ts, checked by
references.test.ts).

Every other test except unfired.test.ts pins its difference from its
reference (`timelinesDiff`):

- Each differing section appears as git-style hunks: `"  "` context,
  `"- "` only in the reference, `"+ "` only in this run.
- Each hunk opens with git's header, `@@ -<start>,<length>
  +<start>,<length> @@` (1-based line numbers in the reference's and the
  run's flattened section), so its position is pinned. Equal sections
  are absent.
- A nested section's list opens with an `[i]` line, and its lines carry
  the same prefix: `[2]` is the third request or turn. An empty list
  still shows its `[i]` line.
- `{}` means the run matched its reference, though `calledEvents` shows
  the hook still ran. Either the hook output nothing in that mode (see
  the exceptions under the mode table) or its output changed nothing the
  projection sees (no entry, request text or frame).
- A frame line can also name a pairing anomaly: `unfinished`,
  `unstarted`, `restarted`, or `answered-as`.

In generated/exit2/PreToolUse.test.ts, for example:

- the tool results become `+ tool_result toolu_ok error
  "PreToolUse:Bash hook error: … ERR2-PreToolUse"`;
- PostToolUse and SubagentStart leave `calledEvents`.

## Coverage

The files are in generated/.

| file                      | scenario                     | modes                                             |
| ------------------------- | ---------------------------- | ------------------------------------------------- |
| references.test.ts        | common session, each trigger | none answered                                     |
| output-kinds.test.ts      | common session               | additional-context, stdout, system-message, exit1 |
| exit2/`<Event>`.test.ts   | common session               | exit2, answering only `<Event>`                   |
| triggers/`<name>`.test.ts | one trigger                  | all five; exit2 once per event                    |
| unfired.test.ts           | own scenarios                | additional-context; full projection               |

- **The common session** (`commonSessionScenario`):
  - two parallel Bash calls, one failing;
  - a foreground subagent;
  - a custom slash command;
  - `setModel`;
  - `/compact`.

  It fires `COMMON_SESSION_EVENTS`.
- **The triggers** (`TRIGGERS`) each set up an event the common session
  never fires:
  - Setup (init, maintenance);
  - Notification;
  - ConfigChange;
  - FileChanged;
  - Elicitation;
  - WorktreeCreate;
  - PermissionDenied;
  - StopFailure.
- **Unfired** (`UNFIRED`) pins events that can't fire under the SDK,
  with the evidence that their trigger was tried.
- **`EVENT_COVERAGE`** (cases.ts) places every SDK hook event: common
  session, a trigger, an unfired scenario, or untested with a reason
  (CwdChanged, WorktreeRemove). It is keyed by the SDK's `HookEvent`,
  so tsc fails when an SDK bump adds an event; cases.test.ts checks it
  against the scenarios.

## Changing the suite

Everything in generated/ is generated; never edit it.

- **After an SDK bump:** run `npm run test:sdk:update-hook-literals`
  (about a minute), then review `git diff`. Read references.ts's diff
  first: a change to the skeleton shows there, and may shift the hunk
  headers of many tests without changing their `+`/`-` lines. A change
  to one output kind shows in its test's `+`/`-` lines. Check that a
  trigger's event is still in its reference's `calledEvents` before
  trusting its tests' `{}`. tsc fails first if the bump added an event
  (place it in `EVENT_COVERAGE`) or changed which events take
  `additionalContext` (update hook.ts's `ADDITIONAL_CONTEXT_EVENTS`).
- **A new trigger:** add it to `TRIGGERS` (scenarios.ts). cases.ts
  derives its reference and its five modes; then regenerate.
- **A new case of another kind:** add it to cases.ts and regenerate.
  Pass a file prefix (relative to generated/) to rewrite only some files:
  `npm run test:sdk:update-hook-literals -- triggers/`. A prefix run
  stops before writing anything if the references changed, since every
  diff is against them.
- **A new event in the common session:** extend its scenario and
  `COMMON_SESSION_EVENTS`. The exit-2 file for the event follows.
- Then run the suite: `npm run test:sdk` runs it with the other SDK
  tests. The known concurrent hooks are sorted within their turn; a
  test that fails on an unchanged tree needs investigating, and a race
  nobody knew of is one possible cause.
