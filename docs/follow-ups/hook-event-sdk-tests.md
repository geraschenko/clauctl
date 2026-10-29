# Hook events: SDK tests, then the hook context policy key

Hooks of any event can hand the agent added context, and users register
hooks clauctl never does (IDE diagnostics, AGENTS.md loaders, …). The
presentation policy must let a user hide or one-line those contexts while
always showing clauctl's own allow feedback. Today the code knows only
the shape clauctl's own hooks produce.

## Current state

- The CLI records a hook's context as a session entry with an
  `attachment` of type `hook_additional_context`:
  `{ hookName, hookEvent, toolUseID, content: string[] }`.
  `hookAdditionalContext` (src/core/session/file.ts) reads it, but its
  doc and type assume PostToolUse or PostToolUseFailure and it drops
  `hookEvent`. The only SDK test that covers it is
  tests/sdk/amend-allow.test.ts, and that test covers clauctl's own hook.
- clauctl registers PostToolUse and PostToolUseFailure hooks
  (`attachFeedback`, src/core/protocol-server/permission-broker.ts).
  They carry the user's typed allow feedback. `allowFeedbackOf`
  (src/core/protocol/permission.ts) recognises that feedback.
- The SDK's `HOOK_EVENTS` (sdk.d.ts) lists 33 events. These hook outputs
  declare `additionalContext`:
  - Notification;
  - PostModelSwitch;
  - PostToolBatch;
  - PostToolUse and PostToolUseFailure;
  - PreToolUse;
  - SessionStart;
  - Setup;
  - Stop and SubagentStart and SubagentStop;
  - UserPromptExpansion and UserPromptSubmit.

## Decided (Anton, 2026-10-30; docs/specs/presentation-policy/elements-as-data.md)

- `HookAdditionalContext` keeps the wire's names
  `{ hookName, hookEvent, toolUseId, content: readonly string[] }`, and
  `hookAdditionalContext` reads `hookEvent`. This lands in step 2 of that
  spec.
- A well-formed context is a `HookAdditionalContextElement`
  `{ context, call: ToolCall | undefined }`. A malformed one stays an
  `AttachmentElement`.
- Only allow feedback is user input: it rises to at least collapsed and
  is never cut (`isConversation`). Every other hook's context takes its
  own key's level and can be hidden or one-lined.
- The policy key projects from `hookEvent` and `hookName`. Its shape waits
  on these tests. Until then the provisional key is
  `attachment:hook_additional_context`, and a context linked to a call
  takes its call's `tool(name)` level.
- These tests come before steps 4–5 (tree, TUI) settle hook contexts.

## Tasks

- [ ] SDK tests (tests/sdk/), one per event whose output declares
      `additionalContext`. Each test registers a hook that returns
      context and pins:
  - the attachment's payload shape;
  - whether `toolUseID` is present and what it names (a call, or nothing
    for non-tool events);
  - when the entry is written relative to the call's result or the turn;
  - whether a live SDK frame carries it too.

  Use the answering shim (`startAnsweringShim`) so the runs cost
  nothing. Follow AGENTS.md's permission policy (never
  `bypassPermissions`).
- [ ] Decide the hook context policy key with Anton: the `--show` syntax
      (for example `hook:<event>` and `hook:<event>:<name>`) and the
      preset rules. Then update the elements-as-data SPEC's Open section
      and its `elementLevel` doc.
- [ ] Open questions that wait on the key (elements-as-data, step 5):
  - how a TUI tool's level combines with its non-feedback contexts'
    levels;
  - where the TUI shows a context whose `toolUseId` names no call.
