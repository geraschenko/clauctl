# Spec: hook events — pin every hook output, then choose its policy keys

> Status: **done (both phases committed 2026-11-05).** Phase A: docs/specs/hook-events/sdk-suite.md. Phase B:
> docs/specs/hook-events/policy-keys.md. Derisked
> with Anton 2026-11-02 (task 9f746fa4, from the presentation policy's
> docs/specs/presentation-policy/elements-as-data.md). Findings and
> probes: docs/derisk/hook-events/FINDINGS.md.
>
> The user manages all git operations; implementing agents must not
> commit, stage, or otherwise mutate git state.

This is an overview: it fixes the decisions made so far and the order of
the phases. Details not settled here are settled in the phase specs.

# SPEC

## Problem

Users register hooks that clauctl never registers (IDE diagnostics,
AGENTS.md loaders, desktop notifications, …), and those hooks produce
output of several kinds that land in the session file, the agent's
context and the SDK stream. The presentation policy must decide how
clauctl shows each kind: a user can hide or one-line other hooks' output,
while clauctl's own allow feedback is always shown. Today the code knows
only the shape clauctl's own PostToolUse hooks produce
(`hookAdditionalContext`, src/core/session/file.ts), and nothing pins
how the CLI records hook output.

`hook_additional_context` is not assumed to be the right framing: the
work first pins everything hook output becomes, then chooses the policy
keys and a default preset against it.

## Success criteria

- An SDK suite (tests/sdk/) pins, for each event that fires under the SDK
  and each output kind:
  - the session entries written, their `hookName` and `toolUseID`;
  - where each entry sits relative to the call's result and the turn;
  - what reaches the agent;
  - the frames streamed.
- It also pins what doesn't happen under the SDK: DirectoryAdded can't
  fire; TaskCreate stays disabled even with `CLAUDE_CODE_ENABLE_TASKS`
  and `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS` set; PermissionDenied
  doesn't fire on a `canUseTool` deny or in `dontAsk` mode, so users'
  PermissionDenied hooks don't fire for denials made in clauctl.
- clauctl's presentation policy has hook-output keys and a default preset
  chosen against that suite, with a catch-all for hook output of events
  the keys don't model.

## Decisions

- **Command hooks**, registered in settings, since that is how users
  register hooks. Callback hooks are covered by
  tests/sdk/amend-allow.test.ts and stream no hook frames.
- **All hook output is in scope:** the `hook_success`,
  `hook_additional_context`, `hook_system_message` and
  `hook_non_blocking_error` entries, what reaches the agent, and the
  stream frames.
- **The round-2 triggers run in every output mode** (Anton,
  2026-11-03), so users' stdout or exit-code hooks on those events are
  pinned too.
- **Exit 2 gets one session per event the round-1 session fires,**
  answered on that event only (hook.mjs's answered-events argument), since
  a blocked UserPromptSubmit stops every later event. The tests show
  which events block rather than assuming it.
- **StopFailure and PermissionDenied get tests,** with the answering shim
  simulating the condition: an HTTP error status (`ApiErrorReply`) for
  StopFailure, a blocking verdict to auto mode's classifier
  (`TextReply`) for PermissionDenied.
- **CwdChanged and WorktreeRemove are recorded as unexplained**
  (FINDINGS.md). The policy keys need a catch-all that decides how to
  show hook output of events not modelled explicitly, including events
  the SDK adds later.
- **The idle-notification gap is its own follow-up:**
  docs/follow-ups/idle-notification-hooks.md.
- **Expected values are literals in the tests,** not checked-in
  captures.

Carried over from elements-as-data (Anton, 2026-10-30):

- `HookAdditionalContext` keeps the wire's names
  `{ hookName, hookEvent, toolUseId, content: readonly string[] }`, and
  `hookAdditionalContext` reads `hookEvent` (done in that spec's step 2).
- A well-formed context is a `HookAdditionalContextElement`
  `{ context, call: ToolCall | undefined }`; a malformed one stays an
  `AttachmentElement`.
- Allow feedback is user input: it takes its own key (`allow-feedback`,
  expanded by default), never rises, and is never cut (`isConversation`).
  Every other hook's output takes its own key's level and can be hidden or
  one-lined.
- The policy key is `hook:<event|*>:<output|*>` (phase B,
  docs/specs/hook-events/policy-keys.md): the event is `hookEvent`, the
  output one of `context`, `stdout`, `message`, `error`, `blocked`,
  `stopped`; allow feedback is its own `allow-feedback` key. A hook
  output whose call is hidden is hidden.
- This work comes before elements-as-data's steps 4–5 (tree, TUI) settle
  hook contexts.

## Phases

1. **A: the SDK suite** (docs/specs/hook-events/sdk-suite.md). The suite
   above, with the probes' command hook and session runner moved into
   tests/sdk/hook-events/. It changes no product code.
2. **B: policy keys, preset and entry types.** Designed against A's
   suite:
   - the `--show` key syntax (for example `hook:<event>` and
     `hook:<event>:<name>`), its catch-all, and the preset rules; then
     elements-as-data's Open section and its `elementLevel` doc;
   - the entry types for every `hook_*` attachment, reshaping
     `HookAdditionalContext` and its element.

   Open questions that wait on the keys (elements-as-data, step 5):
   - how a TUI tool's level combines with its non-feedback hook output's
     levels;
   - where the TUI shows hook output whose `toolUseID` names no call.

# IMPLEMENTATION IDEAS

- The SDK's `HOOK_EVENTS` (sdk.d.ts) lists 33 events. The outputs of 13
  declare `additionalContext`: Notification, PostModelSwitch,
  PostToolBatch, PostToolUse, PostToolUseFailure, PreToolUse,
  SessionStart, Setup, Stop, SubagentStart, SubagentStop,
  UserPromptExpansion and UserPromptSubmit.
- clauctl's own hooks: PostToolUse and PostToolUseFailure
  (`attachFeedback`, src/core/protocol-server/permission-broker.ts) carry
  the user's typed allow feedback; `allowFeedbackOf`
  (src/core/protocol/permission.ts) recognises it.
- Phase B inputs from the derisk: `toolUseID` takes four forms (a call
  id, `hook-<uuid>`, the event name, a bare uuid), and `hookName` is
  `<event>:<matched value>` except on non-tool events'
  `hook_additional_context` (FINDINGS.md).
- Phase B inputs from phase A (tests/sdk/hook-events/README.md, the
  generated references and diffs):
  - 11 events stream no `hook_started`/`hook_response` frames under the
    SDK (ConfigChange, Elicitation, ElicitationResult, FileChanged,
    InstructionsLoaded, Notification, PreCompact, PostCompact,
    SessionEnd, StopFailure, WorktreeCreate), so a live UI can't present
    their output from frames;
  - some outputs leave no observable trace at all (ConfigChange in
    every mode: `{}` diffs);
  - `EVENT_COVERAGE` (tests/sdk/hook-events/cases.ts) places every SDK
    event; CwdChanged and WorktreeRemove are untested.

# WORK LOG

**Instructions**: Update this section during each work session. Add new tasks, mark completed ones with [x], document decisions and problems encountered.

- [x] 2026-11-02: derisk with Anton; probes in docs/derisk/hook-events/.
      The answering shim gained `ApiErrorReply`, `TextReply`, and answers to
      non-streaming requests (committed by Anton).
- [x] 2026-11-03: moved from docs/follow-ups/hook-event-sdk-tests.md;
      phase A spec written.
- [x] Phase A: docs/specs/hook-events/sdk-suite.md. Implemented,
      reviewed (reviewers 856ac8cf, 85f89123), approved by Anton
      2026-11-04.
- [x] Phase B: docs/specs/hook-events/policy-keys.md (spec approved,
      implemented, critically reviewed, reviewed by Anton and committed
      2026-11-05).
