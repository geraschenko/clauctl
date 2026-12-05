The TUI doesn't show when subagents are running. I want to be able to see at least the existence of subagents. It'd be even better if you can switch to them, like in the regular claude TUI.

TODO: once the TUI can see task agents and stop one individually (a per-task
stop control wired to the `stop_task` control request — the passthrough's
`stopTask` already exists), declare `perTaskStopAffordance: true` at
initialize. That flips interrupt semantics: with the declaration, an interrupt
only aborts the current turn and spares running background tasks (the user
stops individual ones through the TUI); without it the CLI fails closed and an
interrupt kills all background tasks. Do not declare it before the affordance
actually exists in the TUI. (Option classified "persist" in
src/core/options.ts since SDK 0.3.250.)

## Entry flags relevant to subagent views (surveyed 2026-09-07)

Sources: the bundled CLI binary, `sdk.d.ts`, and a read-only survey of 343
local session files.

- **`isMeta`** — a user entry the CLI synthesized rather than the user
  typing: skill expansions ("Base directory for this skill…"),
  `<local-command-caveat>` plus local-command output, `/loop`-synthesized
  prompts, poll events. The transcript UI hides them and the SDK's
  `getSessionMessages` drops them, but **the assistant sees them**: later
  entries parent onto them (4 931 turns in the survey; every isMeta entry in
  a live session had a child) and the binary's isMeta filters are
  "is this a human prompt" predicates (attribution, `/resume` listing, the
  transcript view), not the resume-chain builder. They belong in the
  context tree; they are a presentation concern only.
- **`origin`** — the CLI's own "who sent this" verdict on user entries,
  written from 2.1.190 on: `{kind: "human"}` on every prompt the user
  typed, skill invocations (`<command-message>…<command-args>`) included;
  `{kind: "task-notification"}` on subagent-completion injections. Absent
  on command echoes (`<command-name>`, `<local-command-stdout>`), shell-mode
  echoes (`<bash-input>`/`<bash-stdout>`), `[Request interrupted by user]`,
  typed `/compact …` text, and on prompts sent through the SDK's plain
  string input path (clauctl smoke tests) — and on everything before
  2.1.190, so absence is not a verdict. The field is stamped by the host,
  not the CLI (sdk.d.ts: "a host wrapping keyboard input must stamp
  {kind:'human'} explicitly"); clauctl stamps it in request-handlers.ts.
  `promptSource: "sdk"` is the CLI's delivery-path record, present on
  human and test prompts alike. `isMeta` is a different predicate
  ("synthesized, hidden from the transcript view"): command echoes are not
  isMeta, so "user, not isMeta, has text" over-reports human prompts.
  (Survey of 344 local files, 2026-09-07.)
- **`isSidechain`** — subagent transcript entries. The current CLI writes
  them to separate files, `<project>/<sessionId>/subagents/agent-<id>.jsonl`
  (root `parentUuid: null`, `isSidechain: true`, `agentId`); every entry of
  a main session file is `isSidechain: false`. Older CLIs interleaved them
  in the main file, which is why legacy filters exist (seed, message
  mapping). The main agent never sees sidechain entries — it sees the Task
  tool's `tool_result`. Stream-side, subagent traffic carries
  `parent_tool_use_id`; the daemon forwards it to sinks but the
  agent-state fold skips it — deliberately, since the session tracker
  (docs/specs/session-tracker.md) merges the query stream with the main
  file only, and a subagent uuid observed there would never meet its
  entry. Viewing subagent activity means reading the `subagents/` files,
  not filtering the main file; tracking subagent state means a merge per
  subagent file, routed by `agent_id` ("Provenance fields" below), in the
  same shape as the main one.
- **`/btw` (side question)** — the CLI forks the current context
  in-process (`forkOrigin: "btw"`, query source `side_question`), answers
  in the fork, and discards it; nothing enters the main conversation. In the
  CLI's control protocol `side_question` is a `control_request` kind with
  progress messages ("currently only side_question"), but `sdk.d.ts`
  exposes no `Query` method for it — only the progress message type.
  Implementable routes: `forkSession(sessionId, {upToMessageId})` plus a
  one-shot `query({resume: fork})`, or `query({resume, forkSession: true})`.
  Whether the raw `side_question` control request is reachable through
  `Query` needs a probe.

## Direction (2026-09-19)

The agent-state fold skips every query message with a string
`parent_tool_use_id` — user, assistant and their `stream_event`s alike
(`fold-sdk-frame.ts`): none of their ids can meet an entry in the main
file, and their usage describes the subagent's context. Showing subagent
activity means one more `SessionModel` per subagent, with the subagent's
SDK messages (routed by `agent_id`; see "Provenance fields" below)
feeding its query stream and a separate file follower over
`subagents/agent-<id>.jsonl` feeding its file stream — the same merge
shape as the main session, not a filter over the main file.

## Provenance fields (SDK 0.3.332, 2026-11-26)

Source: `sdk.d.ts` 0.3.332 (claude 2.1.332); not yet pinned live.

- **`agent_id`** on `assistant` and `user` messages: "the `task_id` of
  its task events, unchanged when the subagent is resumed. Absent on
  main-thread messages." `user` messages also carry `subagent_type` and
  `task_description`. `stream_event` frames do **not** carry `agent_id`,
  only `parent_tool_use_id`; neither do `tool_progress` frames, which
  carry `task_id` instead.
- **`run_id`** on `task_started`, `task_updated`, `task_progress`,
  `task_notification` and `background_tasks_changed` entries: one run of
  a task. A SendMessage resume keeps the `task_id` and gets a new
  `run_id`; a task's run ids sort in the order the runs opened, so a
  frame naming an older run than the one shown is late.
- **`parent_task_id`** on `task_started` and `background_tasks_changed`
  entries: the `task_id` of the subagent whose agent launched this task.
  Absent when the main thread launched it (or the launcher has no task
  id, or is no longer tracked); a resumed subagent keeps its original
  parent. An unknown id is to be treated as no parent.
- **`subagent_type`** on `task_started`, `task_progress`,
  `tool_progress` and `background_tasks_changed` entries.

What they change:

- **Routing key: `agent_id`, not `parent_tool_use_id`.** Today the fold
  routes subagent frames to their task by `parent_tool_use_id` ==
  `TaskState.toolUseId` (`with-unresolved-tools.ts`), and
  `isSubagentTraffic` tests for a string `parent_tool_use_id`. Plan: key
  both on `agent_id` == `TaskState.taskId`, once a live test in
  `tests/sdk/` pins that every subagent `assistant`/`user` message
  carries `agent_id` and that it equals `task_started.task_id`
  (foreground, background, nested and SendMessage-resumed agents).
  `agent_id` names the subagent itself, where `parent_tool_use_id` names
  the Agent call that spawned it: a background subagent outlives its
  call's `tool_result`, a resume runs under the same task with no new
  call, and a fork or nested agent's call belongs to another agent. With
  `agent_id`, none of these needs a call-to-task lookup. A
  subagent's `stream_event`s still route by `parent_tool_use_id`, through
  the task whose `toolUseId` it is.
- **`parent_tool_use_id` stays the link** from a subagent's stream to the
  Agent tool call that spawned it: what the TUI nests activity under
  ("Where nested activity belongs").
- **Nesting is read, not inferred:** `TaskState.parentTaskId` comes from
  `task_started.parent_task_id` ("Nested tasks").
- **Runs are identified:** `run_id` separates a resumed subagent's runs
  on task frames. `assistant`/`user` messages carry no `run_id`, so a
  message belongs to its task's latest run at arrival. That addresses
  the clumping concern in "Where nested activity belongs": a resumed
  run's activity can be placed at its own `task_started`.
- **Messaging a subagent is still impossible.** `agent_id` is
  output-side provenance only: no input field or `Query` method takes it,
  so "Steering a subagent through the SDK input: refuted" stands.

## Facts and hypotheses from the permission-prompt derisk (2026-09-29)

Source: docs/derisk/permission-prompt/probe-bg-subagent.mjs, FINDINGS.md
"Background-subagent ask", and a subagent file it produced.

- **Identity is `agentId`, not a session id.** Every entry of
  `<project>/<sessionId>/subagents/agent-<agentId>.jsonl` carries the
  _main_ session's `sessionId`, plus `agentId`, `isSidechain: true`,
  `parentAgentId: null` (depth 1). Subagent SDK frames also carry the
  main `session_id`. `agentId` equals `system/task_started.task_id`, and
  the frames' `parent_tool_use_id` equals `task_started.tool_use_id`; a
  `canUseTool` ask from a subagent carries `agentID` = the same id. So
  routing is exact, keyed by task, and a subagent cannot live in
  `AgentState.sessions` (UUID-keyed, routed by `session_id`).
- **Lifecycle** is the task lifecycle: `task_started` (description,
  `subagent_type`, `is_backgrounded`, `spawn_depth`, `task_type`
  `local_agent`; also `local_bash`, `mcp_task`, `local_workflow`, and
  `ambient` tasks sdk.d.ts says to exclude from activity indicators) →
  `task_updated` patches (`status`, `is_backgrounded`) →
  `task_notification` (`completed | failed | stopped`). Foreground
  subagents emit the same messages. After a background task finishes the
  CLI runs an unprompted `init → turn → result` delivering the
  notification; a prompt pushed while a background subagent is running
  (or blocked on an ask) runs immediately as a turn — the main loop is
  not blocked. `AgentState.tasks: TaskState[]` (permission-prompt spec)
  is the task map this note builds on; the per-task `SessionState` is
  the field to add there.
- **Steering a subagent through the SDK input: refuted (2026-10-08).**
  The hypothesis was that an input `SDKUserMessage` with
  `parent_tool_use_id = <the Agent tool_use id>` reaches the running
  subagent. Free answering-shim probes (claude 2.1.280, SDK 0.3.280; a
  throwaway probe written for docs/specs/permission-amend-allow.md, not
  kept) sent such a message
  (`shouldQuery: false`) from `canUseTool` while the subagent's Bash ask
  was parked, then allowed it:
  - foreground Agent (`run_in_background: false`): the message was
    steered into the **main** agent's next request, after the Agent's
    `tool_result` ("The user sent a new message while you were
    working…"). It became a `queued_command` attachment in the main file.
    The subagent's request after its Bash `tool_result` did not carry it;
  - Agent without `run_in_background` (the shim's call ran in the
    background): the message became a plain user entry in the main file
    after the main turn's result. The main agent saw it, as a separate
    text block after the Agent's `tool_result`, in the task-notification
    turn.

  sdk.d.ts has no other route: no `Query` method or input field addresses
  a running subagent. So clauctl cannot steer subagents for now.
  What does reach a subagent is a hook: a PostToolUse `additionalContext`
  returned for a subagent's tool use lands in that subagent's next
  request (tests/sdk/amend-allow.test.ts). Hook inputs carry `agent_id`.
  This lets clauctl attach text to a subagent's tool result, but it is
  not a prompt.
  Still uncertain:
  - whether `shouldQuery: true` (the default) behaves differently. Only
    `shouldQuery: false` was probed;
  - whether the claude TUI's own "message a running subagent" uses a
    control request the SDK does not expose (not checked: no greps of
    the CLI binary);
  - whether the main agent's `SendMessage` tool, which resumes a stopped
    agent by `agentId` (the Agent `tool_result` advertises it), is a
    usable indirect route.
- **`forwardSubagentText`** (`Options`, documented default false): only
  tool_use/tool_result blocks of subagents are forwarded otherwise. The
  probe saw subagent thinking/text frames without setting it, so either
  the default moved or the daemon's invariant options cover it — verify
  before relying on the query side for a nested transcript.

### Tricky implementation bits for a per-task SessionState

1. **Follower per task.** `TrackedSessionLog` owns one follower and one
   file switch (`sessionFilePath(sessionId: UUID)`); a task needs its own
   follower over `subagents/agent-<id>.jsonl`, started at `task_started`
   (the file may not exist yet — same "seed file absent" handling as the
   main session) and closed after `task_notification`.
2. **Routing on the wire and in the fold.** `sessionEntry`,
   `sessionFileChanged`, `scanComplete`, `sdkFrame` resolve their
   session by `session_id` in `observeEvent`; task-scoped events need a
   `taskId` discriminator, and the fold, `eventNodes`/`excludedFromOther`,
   settlement selectors and anomaly bundles a second lookup path
   (`tasks[i].session` instead of `sessions[id]`).
3. **Classification of sidechain files.** The subagent file is mostly
   `attachment` entries (16 of 20 lines in the probe's file); whether
   `expectsSdkTwin`/`expectsSessionTwin` hold for sidechain files is
   unverified — a wrong table produces an anomaly bundle per subagent.
   Derisk with the compact-boundary-style file survey before coding.
4. **Settlement.** `settled()`/`whenSettled` and set-context's quiet
   wait must either include task files or exclude them deliberately;
   set-context restarts the Query, which kills every task, so quiescence
   (no live tasks) is the guard — `isQuiescent` in the permission spec.

## Nested tasks (permission-cli round 2, 2026-10-06)

Subagents can launch subagents (tests/sdk/input-needed.test.ts case 7);
claude's own TUI draws the nesting (`└` under the launching agent). Every
`task_started`, nested or not, arrives as a top-level system message, so
`AgentState.tasks` stays a flat list. For display, add
`TaskState.parentTaskId?: string`, absent when the main agent launched the
task. The fold copies it from `task_started.parent_task_id` (SDK 0.3.332;
the CLI keeps the original parent across a SendMessage resume), treating
an id with no known task as no parent. The view builds the tree from that
pointer. Display questions:

- A background child can outlive its parent (case 8a: the parent ends
  first). Decide how to draw an ended parent that has a live child.
- Stopping a task ends its nested tasks (case 8b).
- `isInputNeeded` does not use the pointer: it judges each live task on
  its own (docs/specs/permission-cli.md, Definitions).

## How long a task stays in `AgentState.tasks` (2026-12-03)

Today every non-ambient task stays, ended or not, until the query session
changes (docs/specs/permission-cli.md, review round 2), so a long session's
list grows with every background Bash call. Nothing outside the fold reads
an ended task: every consumer goes through `liveTasks`.

Why the fold keeps them: a `SendMessage` resume re-emits `task_started`
with the SendMessage call as `tool_use_id`, while the resumed subagent's
frames keep the first Agent call as `parent_tool_use_id`. The fold copies
the first `toolUseId` from the ended entry (`fold-sdk-frame.ts`), and
`with-unresolved-tools.ts` routes frames by it. Only tasks that have
frames and can be resumed need this, so subagents (`local_agent`) do and
`local_bash` does not.

Decided (Anton): retention follows what the TUI will show.

- A background Bash task is shown until it ends, so its entry can go at
  its terminal status.
- A subagent is shown after it ends too, because the main agent can send
  it follow-ups, so its entry stays until the query session changes.

Open:

- `mcp_task`, `local_workflow` and a `task_started` without `task_type`
  (the field is optional): keep or drop? Whether they have frames or can
  be resumed is unknown.
- No test in `tests/sdk/` pins `task_type`. Pin `local_bash` for a
  background Bash call and `local_agent` for subagents before the fold
  branches on it.
- Routing by `agent_id` ("Provenance fields") removes the fold's need for
  the first `toolUseId` on `assistant`/`user` frames, but `stream_event`
  frames carry only `parent_tool_use_id`, so a resumed subagent's stream
  events still need it.
- A per-task `SessionState` on every ended subagent makes each kept entry
  much larger, and `AgentState` crosses the wire in `subscribe`. Decide
  whether an ended subagent keeps its merged state or only its metadata,
  reloading from `subagents/agent-<id>.jsonl` when viewed.

## Where nested activity belongs (2026-10-29)

The TUI nests a subagent's activity (its thinking, text and calls,
streamed with `parent_tool_use_id`) under the Agent call that spawned
it, shown when that call is expanded. The report is not nested: a
foreground Agent's report is its `tool_result`, and a background agent's
arrives later as a task notification turn, both at their point in time.
Anton's concern: if a `SendMessage` resume's frames carry the original
Agent call's id (unverified), the resumed subagent's later work clumps
under the old call, out of time order. The alternative, placing activity
where it arrives, interleaves two agents' calls in one column. The
direction above (one `SessionModel` per subagent, switching to its
transcript) may make the question moot.

## `format` hides subagent activity (2026-11-29)

Formatted messages (`format messages`, the messages leg of `tail` and
`prompt`) never print subagent activity (elements-as-data.md, "Step 6
derisk"; Anton). Decided: when this follow-up is implemented, revisit
whether and how `format` shows it. Known constraint: `format`'s output
is append-only, and a subagent's activity can arrive long after its
Agent call, so it cannot nest under the call without holding the call,
which would stop the stream at every Agent call.
