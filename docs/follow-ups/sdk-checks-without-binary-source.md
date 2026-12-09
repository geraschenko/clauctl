# Checking SDK assumptions once the binary is unreadable

From Claude Code 2.1.339 the bundled binary is compiled ahead of time: its
string constants survive in a pooled table, but the JavaScript around them
is gone (checked 2026-12-09: 2.1.337 holds 28,876 `=>{`, 2.1.340 holds 32).
2.1.337 (SDK 0.3.337) is the last readable version; a copy is at
`~/Downloads/claude-v2.1.337`. clauctl stays on 0.3.337 until this doc's
question is answered well enough to bump.

## What reading the binary did for us

Each needs a replacement before the next bump
(`skills/update-claude-agent-sdk/SKILL.md` names the steps):

- the loader model behind `src/loader-oracle/` and `src/core/tree/`;
- the binary anchors of `src/core/api-messages/` (wire normalization);
- gate defaults and `isEnabled()` predicates (tool roster drift, the
  `tengu_clever_orbit` rollout);
- what a new undeclared frame, request key or beta header is for;
- native wording and layout (`docs/derisk/AGENTS.md`).

## Ideas (none decided)

- **The 2.1.337 source as a reference model.** Behaviour tests say _that_
  something drifted; the old source says where to look. Keep reading it,
  and date every claim taken from it.
- **String-table diffs.** Strings are still greppable: new frame subtypes,
  env vars, gate names, setting keys and user-facing wording show up as
  added strings between two binaries. A script that diffs the string tables
  of the old and new binary would give the bump a list of new names to
  investigate, without their code.
- **Wider behaviour pinning.** Every place the code cites a binary anchor
  becomes a candidate for a test in `tests/sdk/` (the shim suites are
  free) or a probe in the compact-boundary suite. List those anchors and
  decide per anchor.
- **Capture what the CLI sends.** The answering shim and
  `scripts/capture-api-request.ts` already show the request side; the
  SDK test harness already fails on a frame outside `SdkFrame`.
- **Run-time evidence in production.** Unknown frames already raise an
  anomaly; the same could hold for unknown session-entry types and fields.
- **Decompiling the bytecode.** Unknown cost; check what format the
  binaries use before ruling it in or out.

## Undeclared `system` subtypes known from 2.1.337

The 2.1.337 binary defines a schema for these `system` subtypes that
`sdk.d.ts` 0.3.337 does not declare (each marked `@internal` in its schema
text, which is why the declarations leave it out). Not all reach the query
stream: some are session-file entries only. One of them arriving as an
`unknown-frame` anomaly is expected; read its schema in the saved binary
and declare it (`src/core/protocol/sdk-frame.ts`).

`agents_killed`, `api_error`, `away_summary`, `cloud_session_delta`, `code_change_published`, `dev_intent`, `feedback_draft_queued`, `file_attachments_missing`, `file_snapshot`, `inherited_asks_settled`, `instruction_size_warning`, `late_allow_not_run`, `memory_saved`, `model_consent_fallback`, `model_fallback`, `peer_message_hold`, `permission_check_status`, `permission_retry`, `per_turn_effort_changed`, `post_turn_summary`, `scheduled_task_fire`, `session_metadata`, `session_title_changed`, `shell_cwd`, `stop_hook_summary`, `subagent_file_changes`, `task_list_statuses`, `task_summary`, `thinking`, `turn_duration`, `turn_handoff_available`, `turn_preempted`, `ui_focus`, `ui_invalidate`, `ui_log`, `ui_notify`, `ui_notify_cancel`, `ui_panes`, `ui_placed`, `ui_scroll`, `ui_status`, `ui_toast`, `upgrade_relay_marker`, `vcs_state_changed`

Found with:

    grep -oa 'type:[A-Za-z$_]\{1,3\}("system"),subtype:[A-Za-z$_]\{1,3\}("[a-z_]*")' ~/Downloads/claude-v2.1.337

compared with the `subtype: '…'` literals of `sdk.d.ts`.
