# Show "checking permission" while auto mode checks a call

In auto mode a tool call can wait a long time on the CLI's safety check
(the classifier). The TUI shows its ordinary working spinner meanwhile, so
a stuck check looks like a slow model.

The CLI announces the wait with an undeclared frame,
`system/permission_check_status` (`PermissionCheckStatusFrame`,
src/core/protocol/sdk-frame.ts; docs/claude-agent-sdk.md, "The query stream
carries frames the SDK does not declare"): `status: "checking"` once the
call named by `tool_use_id` has waited about four seconds, `status: "done"`
when that wait ends. `agent_id` is set when the call is a subagent's.
Pinned by tests/sdk/permission-check-status.test.ts.

## Decided (Anton, 2026-12-09)

- The spinner changes to something like "checking permission" while a
  check is announced.

## Open

- Where the fact lives: probably `AgentState` (folded from the frame in
  src/core/agent-state/fold-sdk-frame.ts), so every client sees it, cleared
  on `done`, on the turn's result and on a respawn.
- Whether the tool call's own row shows it too (the frame names the call).
- A subagent's call (`agent_id`): the main spinner, or nothing until
  subagent activity is shown (docs/follow-ups/subagent-activity.md).
- Wording: check what the native TUI shows (2.1.337 source at
  ~/Downloads/claude-v2.1.337; search `permission_check_status`).
- Today `sdkFrameNotices` ignores the frame (src/view/element/notice-builders.ts).
