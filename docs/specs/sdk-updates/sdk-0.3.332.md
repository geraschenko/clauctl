# SDK migration report: 0.3.280 → 0.3.332

Date: 2026-11-26. Bundled Claude Code 2.1.280 → 2.1.332 (manifest commit
`f2426755`, build 2026-11-24). `@anthropic-ai/sdk` unchanged (0.128.0).
Procedure: `skills/update-claude-agent-sdk/SKILL.md`. Status: migrated
and live-verified (2026-11-26); decisions open under Unresolved risks.

## How the SDK is changing

Read for what clauctl could do next, not only for what it must change.

- **Hosting and startup cost.** A `./core` entry (same `query()` surface,
  about a quarter of the eagerly loaded code, peers `zod`/MCP SDK not
  inlined). `prewarm()` / `SpareProcess` (alpha): park a spawned CLI with
  tools, plugins and MCP handshakes done, and claim it for a session later;
  a claim fails closed when its options can't be applied, and the host falls
  back to `query()`. Node ≥ 18.14.
- **Launch hardening.** `mcpServersDelivery: 'initialize'` sends MCP
  servers over stdin, so their `env`/`headers` stay off argv ('argv' is
  deprecated and will stop being the default). New `SDKStartupFailureReason`s
  (`initialize_fields_not_delivered`, `managed_settings_not_delivered`,
  `org_config_refused`, `sandbox_required_unavailable`, …) make startup
  refusals explicit.
- **Permissions move into the CLI.** An unset `permissionMode` is no longer
  forced to `default`: the CLI resolves the starting mode as `claude -p`
  does (settings `defaultMode`, else `auto` where available; `default` on
  third-party providers, with telemetry off, or on a fresh install).
  Interactive claude now starts in `auto` too (2.1.326, 2.1.328).
  `setPermissionMode` returns the mode in effect and rejects a refused one.
  The `PreSkillShellCommand` hook covers the `` !`cmd` `` lines in skills and
  commands, which ran without a PreToolUse before. Hook matchers gain
  `onFailure: 'block'` (fail closed when the hook itself fails);
  `updatedInput` is validated (2.1.300); long hooks send progress
  heartbeats (2.1.323).
- **Background work becomes addressable.** Task frames carry `run_id`,
  `parent_task_id`, `subagent_type`; assistant and user messages carry
  `agent_id` (the subagent's task id), so subagent traffic is attributed
  directly rather than inferred from `parent_tool_use_id`. Wire-only control
  requests `get_task_output` (tail of a background shell's output) and
  `set_has_subscribers` (stream-hold tuning) have no `Query` method. Fork
  subagents are on by default in `-p` and the SDK (2.1.302, 2.1.328).
- **Plugins at runtime.** `reloadPlugins({ addPlugins, refuseIfBusy })`;
  init reports `plugin_errors`.
- **Transcript and resume robustness.** Many resume/compaction fixes
  (2.1.300, 2.1.304, 2.1.311, 2.1.327). Transcripts now record each API
  request's system prompt, tools and parameters (2.1.300).
  `session_writes_lost` reports a full disk at exit. `conversation_reset`
  gains `trigger` and, for `/clear`, `user_message_uuid`. Relayed mid-turn
  text is marked `isSynthetic` (2.1.332).
- **Session management helpers.** `archiveSession` / `unarchiveSession`
  join rename/tag/delete (a mark beside the local transcript).
- **Tool vocabulary as data.** `BUILTIN_TOOL_NAMES` and
  `LEGACY_TOOL_NAME_ALIASES` (alpha; not exhaustive: the session's tools
  are init's `tools`). `matchDeniedModels()`.
- **Tool schemas.** Agent `effort`; Read `allow_large` and no
  `file_unchanged` output; AskUserQuestion answers gain `unanswered`;
  WebFetch `offset`; Glob/Grep `timedOut`; WebSearch `snippet`; new
  `OfferChromeSetup`.
- **Misc.** Results carry `credential_expires_at`; `AgentDefinition`
  gains `autoCompactWindow`; `applyFlagSettings` rejects a call that would
  discard the flag layer (2.1.325).

Opportunities for clauctl (none adopted; each needs its own decision):

- Subagent attribution from `agent_id` / `parent_task_id`
  (docs/follow-ups/subagent-activity.md).
- `prewarm()` for faster revival of dormant agents.
- Hook `onFailure: 'block'` on the permission broker's feedback hooks.
- TUI: a `session_writes_lost` banner; AskUserQuestion `unanswered`;
  a warning from `credential_expires_at`.
- `get_task_output` would back a background-shell view, but needs a
  `Query` method first.

## Declaration changes and disposition

- `Options.mcpServersDelivery`: invariant, set to `'initialize'`
  (`invariantOptions`).
- `Query.setPermissionMode` → `{ mode? } | undefined`: `applyMutation`
  returns the mutation as applied (`MutationOutcome.appliedMutation`), which
  `controlApplied` broadcasts and agent.json persists (the merge of
  runtime mutations into the persisted options).
- `Query.reloadPlugins` gains `addPlugins`, `refuseIfBusy`:
  `reload-plugins --add-plugin <dir>` (repeatable, resolved absolute) and
  `--refuse-if-busy`. Added plugins persist into `plugins`, a held reload's
  too (a respawn starts a new prompt cache).
- `HookEvent` `PreSkillShellCommand`: hook-events trigger
  `skill-shell-command` (tests/sdk/hook-events/scenarios.ts).
- `SDKSessionWritesLostMessage`: listed in the hook-events timeline switch;
  the TUI drops it with other unrendered system frames.
- No Query methods added or removed; nothing clauctl imports was removed.

## Runtime drift (not in declarations) and disposition

- **Starting permission mode** (above): clauctl follows native claude
  (Anton, 2026-11-26). `buildOptions` in
  `src/core/protocol-server/daemon.ts` no longer forwards the settings
  mode, and the AgentState seed reports no mode until init when neither
  spawn options nor settings name one. `tests/sdk/permission-mode.test.ts`
  now pins that an unset mode resolves settings' `defaultMode` in the CLI;
  `docs/claude-agent-sdk.md` updated.
- **Deferred-tool roster hints.** A roster line may be `Name: <usage
  hint>`; `scripts/claude-tools/capture-addon.py` accepts both forms.
- **WebFetch moves to a subagent under a GrowthBook experiment.** With
  gate `tengu_clever_orbit` on (it is for the capturing account), the
  main thread loses WebFetch to a built-in `web-fetch` agent, and
  subagents still call WebFetch. It was an artifact of how the capture
  runs claude: Anton's sessions never fetch gates
  (`CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` in his settings) and have
  WebFetch; `allow_web_fetch` and the MITM proxy play no part.
  `scripts/claude-tools/capture.ts` pins `CLAUDE_CODE_WEB_FETCH_AGENT=0`;
  the recapture added WebFetch and changed nothing else, so
  `src/tui/permission-views.ts` uses the generated `WebFetchInput`.
  capture.ts now prints roster drift against the previous capture and
  `BUILTIN_TOOL_NAMES`, with the expected absences in
  `scripts/claude-tools/roster-drift.ts`
  (`docs/derisk/tool-roster/FINDINGS.md`).
- **Auto mode's classifier runs on the API server.** It is no longer a
  separate non-streaming request: the main request asks for it
  (`safeguards`, beta `dangerous-tool-use-2026-09-03`) and the verdicts
  arrive in `message_delta.delta.safeguard_results`. A reply without them
  denies every call that needs the check ("Auto mode is unavailable…").
  `scriptedReply` (`tests/sdk/hook-events/run.ts`) now answers with
  verdicts, so the permission-denied trigger is a classifier block again
  (wire format: `docs/derisk/hook-events/FINDINGS.md`); the `<shim>`
  normalization, which only that warning needed, is gone.
- **`background_tasks_changed` after `conversation_reset`.**
  `tests/sdk/clear-session.test.ts` tolerates it in the reset turn.
  `conversation_reset.user_message_uuid` is pinned there; the fold
  (`fold-sdk-message.ts`) excludes the reset prompt by it.
- **tool_use `caller` goes out on the wire.** `toApiMessages` passes it
  through (`docs/specs/api-messages.md`; api-context "tool call").
- **`nested_memory` payloads** need `content.content` to pass the CLI's
  load validation; the api-context fixture follows.
- **`credential_org` attachments** (new: the account's organization,
  written at session start and on account change) never reach the wire:
  the CLI's message filter drops them with `tool_results_cut`,
  `tool_offer_record` and `whole_texts_withdrawn`. All four join
  `RENDERS_NOTHING` (`src/core/api-messages/render-attachment.ts`);
  api-context "credential_org" pins the first. `FIXTURE_VERSION` is
  2.1.332.
- **Queued-batch merge.** A block-form member other than the last now
  ends its last text block with `\n` (`joinedPrompt`,
  `tests/sdk/queued-batches.test.ts`, `docs/specs/query-pending-list.md`).
- **Long-sleep block.** The CLI refuses a foreground Bash whose first
  command is `sleep N` with N ≥ 25 (pointing at Monitor);
  `tests/sdk/input-needed.test.ts` 5a/8b open with `echo started`.
- **Resume heal of the trailing turn.** A turn cut off before any
  tool_result keeps its calls, each answered by a synthetic
  "[Tool call interrupted: the session ended before this call's result
  was recorded…" result (p20-kill0, p20-kill1). The loader's
  `sanitizeForResume` and `ToolGroup.excludedAtEnd` follow
  (`src/core/tree/loader.ts`, `docs/specs/loaded-context.md`). The
  binary re-read traced the heal's scope and gates (FINDINGS.md §4): the
  scope is the last API response with no prompt after it, so a trailing
  system row does not end it. The loader already matched; the context
  tree's `ToolGroup` did not, and now judges by `opensTurn`
  (p20-kill1-trailing-system). `check-reports.mjs` pins only 0.3.332;
  the older outcomes are in FINDINGS.md "Version drift observed". The
  compact writer's keep reach moved: p4.q7's `/compact` request carries
  5 messages (3 through 2.1.280).
- **Rewind past a compaction.** A native rewind to a prompt before the
  last compaction keeps the prompt's pre-compaction parent and writes no
  boundary. Resume reattaches it under the last boundary's preserved
  tail (p21, `loadedContext` matches); the rewinding process sent the
  earlier summary's chain instead, which the context tree shows
  (session 72283940; FINDINGS.md "Rewind past a compaction").
- **Request records in transcripts** (2.1.300): `api-request-shape`,
  `api-request-blob` and `api-request` entries, content-addressed and
  delta-encoded (`base`/`keep`/`tail`), deduplicated only within one
  process (9 processes wrote one 47 KB shape 9 times; shapes run
  37–99 KB). They carry no uuid: the canonical filter passes them, `format
  entries` shows a fallback line, tree and messages views ignore them,
  MessageProjector drops them, the daemon forwards them. Other new
  uuid-less entries: `atis-latch`, `tools-used`, `cost-state`,
  `session-owner`.
- **Native TUI** (`docs/derisk/tui-parity/diff-catalog-2.1.332.html`):
  prompt gutter grey 239 → 246 (followed in
  `src/tui/components/user-message.ts`); boundary wording "(ctrl+o for
  the summary)" plus the saved-transcript path; banner feet and model
  label; keyword colour; Write's filename as an OSC 8 link (decided:
  clauctl's result line drops the filename, which the linked header
  carries); clauctl's compaction row gained an indent from its own
  elements-as-data change (decided: intended).
- **Argv value syntax.** `initialize()` now emits most flags as
  `--flag=value`, and a value starting with `-` always so (0.3.280 used
  `--flag value`). `parseClaudeFlags` accepts both forms; re-read against
  the 0.3.332 builder, `src/core/options.ts` is unchanged apart from its
  pin.
- **Stale binary anchors.** `case"already_read_file"` now hits only the
  loader's validator and the TUI renderer: the attachment renderer moved most
  types into a type-keyed table ahead of a residual switch. Re-read on
  2.1.332 (docs/derisk/api-context-view/P0-binary-read.md, "2.1.332"):
  every listed type still renders to nothing; the renderer adds eleven
  (`withheld_memory`, `goals`, `project_doc_reads`, `message_pdf_reads`,
  `advisor_stripped`, `progress_reminder_sent`, `prompt_as_file`,
  `session_cron_carry`, `projects_thread_ask`, and unhandled
  `audio_transcript`, `instruction_files_not_loaded`), now in
  `RENDER_SWITCH_EMPTY_TYPES`. `render-attachment.ts` anchors are replaced
  with literals that each grep to one hit. Open: the CLI skips snapshot
  replay for `project_doc_reads`/`message_pdf_reads` (renders nothing even
  with a snapshot), while `renderAttachmentEntry` replays any valid
  snapshot.

## Tests

Offline: typecheck clean; unit tests green.

Live (2026-11-26):

- Tool-schema capture: 31 tools, roster with hints; recaptured
  2026-11-27 with the WebFetch pin: 32 tools, roster drift only
  "appeared: WebFetch".
- Hook literals: `skill-shell-command` regenerated; 2026-11-27 all
  regenerated with the classifier verdicts (only permission-denied's
  literals changed, besides each test's new scenario comment).
- `npm run test:sdk`: 190/196. The six failures were all drift (above);
  each file passes on rerun after its fix: api-context 19/19,
  clear-session, queued-batches, input-needed, compact-boundary-injection
  (`check-reports.mjs` PASS, 75 assertions; the run rewrote its
  checked-in captures).
- TUI parity `--recapture-claude`: 0/12 identical; every hunk not in the
  2.1.332 catalog matches its 2.1.280 capture.
- Permission dialogs (`capture-dialogs.ts --recapture-claude`,
  2026-11-27): all 23 scenarios; new layout diffs
  catalogued as `dialog-*` in `docs/derisk/tui-parity/diff-catalog-2.1.332.html`.
  Anton's triage (2026-11-27): `dialog-body-frame` matched (the dialogs
  frame their body in `╌` rules at indent 1); `dialog-amend-keys` a
  deliberate divergence.
  The stamp tests (`ask-user-question.test.ts`,
  `permission-suggestions.test.ts`) pass live and are stamped 2.1.332.
  They were missed in the first pass because the skill's step 7 named only
  `capture.ts`, and the dialog captures live in the gitignored `out/`, so
  nothing showed them as stale; step 7 now runs both.
- `scripts/capture-api-request.ts --check`: clean on p20-kill1-later after
  the `credential_org` fix. On p7, the documented unsettled-tail synthetic
  turn. On a claude-tools capture session, the unmodelled tool-load
  content (`docs/specs/api-messages.md`, Edge cases); `splitPromptTurn`
  now accepts `tool_removal` blocks in the system tail
  (`CapturedSystemTail`).
- 2026-11-27, after the review round:
  - Amend re-probe (answering shim, $0): an SDK allow still cannot carry
    native's amend text block; clauctl keeps the PostToolUse hook
    (`docs/specs/permission-amend-allow.md`).
  - The answering shim warns on request body keys and betas outside
    its allowlists; the free shim suites and live `api-context` (19/19)
    print no warnings.
  - Tool-schema capture: 33 tools (SubagentHandback from the new
    subagent phases), no roster drift, schemas unchanged; each tool now
    records `capturedIn` (`docs/derisk/tool-roster/FINDINGS.md`).
  - Permission dialogs, clauctl side only: all 23 scenarios; every
    framed body matches claude's.
  - TUI parity `web-fetch` and `tools` recaptured with the header links,
    header paths and the WebFetch fold.
- 2026-11-28:
  - `npm run test:sdk` (Anton, from a colour terminal): 22 hook-events
    failures, none of them SDK drift. `node --test` sets `FORCE_COLOR=1`
    on a colour TTY, the harness passed it to the CLI, and claude
    coloured its `/compact` output. `tests/sdk/harness.ts` now deletes
    `FORCE_COLOR`/`NO_COLOR`; the 19 affected files pass on rerun under
    a pty.
  - `npm test` in a hyperlink-capable tmux: 5 failures from pi-tui
    probing the tmux client; `npm test` sets `PI_HYPERLINKS=0`
    (AGENTS.md, Verification).
  - Tool-schema capture on `claude-opus-5-5` in every thread, `auto`
    copies stored, the default-mode main thread as a fourth phase:
    33 tools, no roster drift; only Bash has a `descriptionVariants`
    entry (main, default). The general-purpose subagent on Opus 5.5 has
    no ListAgents or ReportFindings, which it had on haiku
    (`docs/derisk/tool-roster/FINDINGS.md`).
- Stamps re-verified to 2.1.332/0.3.332 where the live evidence covers
  them; stamps recording when something was observed are left as history,
  except in `tests/sdk/`, which pins only the current version (the drift
  its "since 2.1.332" notes described is under Runtime drift).

## Unresolved risks

- After a native rewind past a compaction, the context tree (the live
  chain) and `loadedContext` (what a resume presents) disagree, and
  `check-context-at` reports those prefixes. Decided (Anton, 2026-11-27):
  left as is, a native bug (native writes no boundary there); clauctl's
  own rewinds always write one (`docs/specs/context-tree.md`, Edge cases).
- Not modeled by the loader: the heal's gates clauctl never triggers (a
  flag-gated `rewound`/`cutUuid` rewind checkpoint, copied sessions,
  `replyOnResume`, `resumeInterruptedTurn`), and a legacy
  `preservedSegment` boundary whose segment walk resolves (FINDINGS.md
  §2, §4).
- A block → block queued merge (both members block-form) is unobserved;
  `joinedPrompt` assumes the same `\n` rule.
- Transcript growth from the request records (no cross-process dedup).
- `tool_results_cut`, `tool_offer_record` and `whole_texts_withdrawn` in
  `RENDERS_NOTHING` rest on the binary filter alone; no session written
  so far contains them.
- The CLI skips snapshot replay for `project_doc_reads` and
  `message_pdf_reads`, so they reach the wire as nothing even with a
  `rendered` snapshot; `renderAttachmentEntry` replays any valid snapshot
  before consulting `RENDERS_NOTHING`. Unobserved: no local session
  contains either type (2026-11-27). Fixing it means checking these types
  before snapshot replay (`docs/derisk/api-context-view/P0-binary-read.md`,
  2.1.332 section).
- `hook_success` entries without `rendered` (events the CLI renders
  nothing for) take the fallback guess; since 2.1.280 a missing snapshot
  may itself mean "renders nothing".
