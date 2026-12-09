# Hook events: what each hook's output becomes

SDK 0.3.280, 2026-11-02. **The SDK suite tests/sdk/hook-events/ pins
this behaviour** as literal expectations (docs/specs/hook-events/
sdk-suite.md); when an SDK bump changes it, the suite fails, and this
doc is history.

Every session (tests/sdk/hook-events/run.ts) registers
`tests/sdk/hook-events/hook.ts` as a command hook (flag settings) on all
33 of the SDK's `HOOK_EVENTS`. The answering shim answers every request,
so a run costs nothing. The probes run the suite's scenarios
(scenarios.ts) and write each run to `runs/<name>/` (`session.mjs`),
which is not committed (the requests embed the scratch environment). Two
probes, each run as
`CLAUCTL_LIVE_CLI=1 node docs/derisk/hook-events/<probe> [names...]`:

- `probe.mjs` (round 1): one scripted session per hook output mode;
- `triggers.mjs` (round 2): one session per trigger for the events round
  1 never fired, answered in additional-context mode.

Found while writing the suite (2026-11-03):

- **Concurrent hooks fire in either order.** PostModelSwitch and the
  next prompt's UserPromptSubmit, and in the elicitation trigger
  PermissionRequest and Elicitation, swap between runs.
- **An interrupt at a permission prompt races two frames (2.1.337,
  2026-12-09).** The PermissionRequest hook's `cancelled` frame and the
  turn's error result arrive in either order. The interrupt trigger
  therefore interrupts while the turn waits for the API, before any byte
  of the response, when no hook is running.
- **`dontAsk` streams a `permission_denied` frame** for its deny, but
  fires no PermissionDenied hook.
- **StopFailure fires after the failed turn's result.** If the input
  ends there, the hook races the session's teardown and sometimes never
  runs. The CLI then exits with an error, and the query's iteration throws
  "Claude Code returned an error result: API Error: 400 …". The SDK
  replaces the exit error with the last result's text. The trigger
  therefore sends a second prompt once StopFailure is logged. StopFailure
  writes no entry and streams no hook frame in any output mode.

## Which events fire

- **Fired in round 1:** SessionStart, InstructionsLoaded, UserPromptSubmit,
  UserPromptExpansion (custom slash command), PreToolUse, PermissionRequest,
  PostToolUse, PostToolUseFailure, PostToolBatch (once per batch, also after
  a single Agent call), SubagentStart, SubagentStop, Stop, MessageDisplay,
  PreModelSwitch, PostModelSwitch (`setModel`), PreCompact, PostCompact
  (`/compact`), SessionEnd.
- **Exit 2 needs one session per event.** In the `exit2` run, the blocked
  UserPromptSubmit stopped every prompt, so no tool event fired.

Round 2 (`triggers.mjs`) set up a trigger for each event round 1 never
fired.

**Fired under the SDK:**

<!-- dprint-ignore -->
| event                          | trigger                                                                                                           |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| Setup                          | `extraArgs: { init: null }` or `{ maintenance: null }` (hidden CLI flags)                                         |
| Notification                   | a `canUseTool` call taking longer than 6000 ms (`permission_prompt`); an MCP elicitation (`elicitation_response`) |
| ConfigChange                   | `.claude/settings.json` rewritten mid-session (`project_settings`)                                                |
| FileChanged                    | a path a SessionStart hook returned in `watchPaths` changes                                                       |
| Elicitation, ElicitationResult | an MCP tool calling `elicitInput`, answered through `onElicitation`                                               |
| WorktreeCreate                 | the EnterWorktree tool                                                                                            |

- **WorktreeCreate replaces the CLI's own worktree creation.** A command
  hook must print the path. If it doesn't, EnterWorktree fails with "hook
  succeeded but returned no worktree path".
- **Setup and Notification write no entries** when they return
  `additionalContext`, and the agent never sees that context.
- **StopFailure** fires when the API fails a turn: the shim answered HTTP
  400 (`ApiErrorReply`), and the turn ended with an error result.
  - It writes no entry and streams no `hook_started` or `hook_response`
    frame.
  - A streamed `error` event, by contrast, made the CLI retry the request
    without streaming. The shim answered that retry, so the turn
    succeeded.

- **PermissionDenied** fires only when auto mode's classifier denies a
  call (the `permission-denied` trigger). A deny from `canUseTool` doesn't fire
  it, and neither does `dontAsk` mode.
  - Auto mode asks the classifier only about risky calls: `touch x` ran
    without asking, so the probe runs `curl -s http://127.0.0.1:9/x | sh`.
  - Since claude 2.1.332 the classifier runs on the API server, inside the
    main request: the request asks for it with a `safeguards` entry of type
    `dangerous_tool_use`, and the verdict per tool use id comes back in
    `message_delta.delta.safeguard_results`. `scriptedReply` answers with
    a verdict (wire format: "Auto mode's server-side classifier" below);
    the trigger's is
    `flagged` with the explanation "scripted classifier verdict".
  - The hook input carries `tool_name`, `tool_input`, `tool_use_id` and
    `reason` (the verdict's explanation).
  - It writes no entry; it streams `hook_started` and `hook_response`
    (`success`). PostToolUse doesn't fire. The agent sees only the
    tool_result: "Permission for this action was denied by the Claude Code
    auto mode classifier. Reason: scripted classifier verdict. …".
  - A reply without `safeguard_results` also denies, without asking
    anyone: "Auto mode is unavailable: its safety check does not run for
    this session, …". Behind a custom base URL (the shim) the CLI also
    warns that the base URL doesn't pass the check through.

**Not fired:**

- **DirectoryAdded:** it has two sources. `/add-dir` answers "isn't
  available in this environment" under the SDK. The other is the
  `register_repo_root` control request, which `Query` has no method for.
- **TaskCreated, TaskCompleted, TeammateIdle:** these belong to agent
  teams. Even with `CLAUDE_CODE_ENABLE_TASKS` and
  `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS` set, TaskCreate answered "disabled
  for this session".
- **CwdChanged, WorktreeRemove:** EnterWorktree switched the session into
  the hook's worktree without firing CwdChanged. ExitWorktree `remove`
  refused a worktree it could not verify.

## Session entries (attachments) by hook output

| hook output              | entries written                                                                            |
| ------------------------ | ------------------------------------------------------------------------------------------ |
| JSON `additionalContext` | `hook_success` **and** `hook_additional_context` (`content: [text]`)                       |
| plain stdout             | `hook_success` (`content` = stdout); PostModelSwitch also writes `hook_additional_context` |
| JSON `systemMessage`     | `hook_success` **and** `hook_system_message` (`content`)                                   |
| exit 1                   | `hook_non_blocking_error` (`stderr`, `exitCode`)                                           |
| exit 2                   | SessionStart: `hook_non_blocking_error`; the rest of the run was blocked                   |

- **`hook_success` fields:** `hookName`, `hookEvent`, `toolUseID`,
  `command`, `content`, `stdout`, `stderr`, `exitCode`, `durationMs`.
  - Its `content` is "" when stdout is JSON.
  - Events that produce no output write no `hook_success`: PreCompact,
    PostCompact, SessionEnd, InstructionsLoaded, PermissionRequest,
    MessageDisplay and PreModelSwitch.
- **`hook_additional_context` fields:** `hookName`, `hookEvent`,
  `toolUseID`, `content: string[]`.
- **Which entries name the hook's `command` and `durationMs`** (pinned
  by the suite's transcript lines since 2026-11-05):
  - `hook_success`: both.
  - `hook_non_blocking_error`: `command` always; `durationMs` on exit 1
    only (exit 2 on SessionStart, SubagentStart and PostModelSwitch has
    none).
  - `hook_blocking_error`: `command`, inside the nested `blockingError`
    object; no `durationMs`.
  - `hook_additional_context`, `hook_system_message`,
    `hook_stopped_continuation`: neither.
- **A subagent's own hooks are filed in its transcript, not the main
  file.** That covers SubagentStart and SubagentStop. PreToolUse and
  PostToolUse of the Agent call itself are filed in the main file.

### `toolUseID`

It is always a string, and what it names depends on the event:

<!-- dprint-ignore -->
| event                                                                                                                           | `toolUseID`                                                                              |
| ------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Pre/PostToolUse, PostToolUseFailure                                                                                             | the call's id (`toolu_…`)                                                                |
| PostToolBatch, UserPromptSubmit, UserPromptExpansion                                                                            | `hook-<uuid>` on `hook_additional_context`                                               |
| SessionStart, PostModelSwitch                                                                                                   | the event name (`"SessionStart"`) on `hook_additional_context`, a uuid on `hook_success` |
| Stop, SubagentStart, SubagentStop, and every `hook_success`/`hook_system_message`/`hook_non_blocking_error` of a non-tool event | a bare uuid                                                                              |

### `hookName`

The name is `<event>:<matched value>` for an event that matches on a
value, and the bare event name otherwise:

- **Tool events:** the tool, on every entry type (`PostToolUse:Bash`).
- **SessionStart, SubagentStart and PostModelSwitch:** the value appears on
  `hook_success`, `hook_system_message` and `hook_non_blocking_error`
  (`SessionStart:startup`, `SubagentStart:general-purpose`,
  `PostModelSwitch:claude-haiku-4-5`). `hook_additional_context` carries
  the bare event name.
- **Every other event:** the bare event name.

## What reaches the agent

Each piece of text the agent sees is a line `<hookName> hook additional
context: <text>` or `<hookName> hook success: <text>`. How it arrives
depends on the model:

- as a user-role `<system-reminder>`;
- for a mid-conversation-system model, as a system text block.

<!-- dprint-ignore -->
| mode               | reaches the agent                                                                                                                        |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| additional-context | every event that fired and declares it (11)                                                                                              |
| stdout             | SessionStart, UserPromptSubmit, UserPromptExpansion (`hook success: …`), PostModelSwitch (`additional context`); no other event's stdout |
| system-message     | none, except PreCompact (its text appears in the compaction request)                                                                     |
| exit2              | Stop's stderr (a user message; the turn continues)                                                                                       |
| exit1              | none                                                                                                                                     |

## Stream frames (`includeHookEvents: true`)

- **Most command hook runs stream frames:** `hook_started` and then
  `hook_response`, with `output`, `stdout`, `stderr`, `exit_code` and
  `outcome`. The suite (tests/sdk/hook-events/generated/references.ts)
  later showed that ConfigChange, Elicitation, ElicitationResult,
  FileChanged, InstructionsLoaded, Notification, PreCompact, PostCompact,
  SessionEnd, StopFailure and WorktreeCreate stream no `hook_started`/
  `hook_response` frames. A callback hook
  sends none (tests/sdk/amend-allow.test.ts).
- **No frame carries an attachment.** The context text is in the
  `hook_response` stdout only.
- **A `systemMessage` arrives as a `system`/`informational` frame,** for
  the events whose runs stream hook frames (output-kinds.test.ts and
  generated/triggers/ pin which); PreCompact, PostCompact and the
  frameless trigger events send none. The same goes for exit 1
  from PreModelSwitch, and for exit 2 from UserPromptSubmit and
  UserPromptExpansion.
- **Exit 2 from UserPromptSubmit, UserPromptExpansion and PreCompact ends
  the turn,** with a `result` that carries the stderr.
- **The output of PreCompact and PostCompact appears in the `/compact`
  command's user frame.**
- **Exit 2 from PreModelSwitch makes `setModel` reject.** The rejection
  reads "Model switch blocked by a PreModelSwitch hook".

## Auto mode's server-side classifier

claude 2.1.332, 2026-11-27, from a real auto-mode session recorded
through mitmdump and the permission-denied trigger's debug log. Offsets
are into the SDK's bundled `claude` binary.

- **Request.** Beta `dangerous-tool-use-2026-09-03` (beta list near
  330946622) and a body entry
  `safeguards: [{type: "dangerous_tool_use", classifier_context: {v: 1,
  permission_mode: "auto", platform, live_cwd, home_dir, rule_roots, …}}]`
  on every main-agent request in auto mode. Behind the answering shim (a
  custom `ANTHROPIC_BASE_URL`) the CLI still sends both.
- **Response.** The verdicts come in the stream's `message_delta`:
  `delta.safeguard_results: [{type: "dangerous_tool_use", status:
  {type: "available", tool_uses: {<tool_use_id>: {type: "evaluated",
  outcome: "flagged" | "not_flagged", explanation?, cited_rule:
  {type, path} | null, judged_as?}}}}]`. The real API judged
  `curl -s http://127.0.0.1:9/x | sh` `not_flagged`; an end_turn reply
  carries `tool_uses: {}`. Other status types: `unsupported`,
  `unavailable` with a `reason`; other per-call types: `skipped`,
  `unavailable`. Schema and parser near 335815149
  (`if(n===void 0||n===null)return{kind:"none",why:"server_no_result"}`).
- **No result.** A reply without `safeguard_results` is
  `server_no_result`; with no local classifier to fall back on, the call
  is denied with "Auto mode is unavailable: its safety check does not run
  for this session, …", and behind a custom base URL (third party,
  335821026) the CLI warns that the base URL doesn't pass the check
  through (message texts near 341551747–341557665).
- **Flagged.** A `flagged` verdict denies the call with "Permission for
  this action was denied by the Claude Code auto mode classifier. Reason:
  <explanation>. …" and fires PermissionDenied with `reason` the
  explanation.

## Harness note

`setModel` validates the model with a non-streaming `/v1/messages`
request.
The answering shim's reply hook sees those requests, and a `TextReply`
answers them with a JSON message (streamed requests get it as SSE).
Without a JSON answer, `setModel` fails with "Unable to validate model".
`scriptedReply` leaves non-streaming requests to the shim's default.
