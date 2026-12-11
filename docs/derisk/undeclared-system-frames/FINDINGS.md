# Undeclared `system` subtypes: which can reach clauctl

Question (tg 88c05bf2, 2026-12-10): the Claude Code 2.1.337 binary defines
schemas for 44 `system` subtypes that `sdk.d.ts` 0.3.337 does not declare
(list: `docs/follow-ups/sdk-checks-without-binary-source.md`). Which of
them can arrive on the query stream of a session clauctl hosts?

Method: the saved binary `~/Downloads/claude-v2.1.337` was read for each
subtype's schema text and emit sites (byte offsets below are into that
file; minified names are its own). A verdict of "arrives" is then pinned
by a shim test. A verdict of "cannot arrive" rests on the reading alone.

## How a frame gets to stdout

- **The converter.** A headless session passes every message of the query
  loop through one converter (`N1l`, 399983870). For `type: "system"` it
  forwards `status`, `init`, `notification`, `api_retry`,
  `model_refusal_fallback`, `model_refusal_no_fallback`, `memory_recall`,
  `thinking_tokens`, `compact_boundary`, `informational`, `model_fallback`
  and `model_consent_fallback`, and drops every other subtype. So an
  internal transcript message (`turn_duration`, `stop_hook_summary`, …)
  reaches the session file, in camelCase, and never the stream.
- **The event queue.** `Gs(frame)` (350287055) queues a frame, and a
  session started with `--output-format stream-json --verbose` (the SDK's
  flags) writes the queue to stdout with no subtype filter (`ete`,
  ~401951900). Every `Gs` call that runs in a local session arrives.
- **Not filters.** The two long `subtype === …` lists (~383066245,
  ~401951186) choose what the REPL renders and what counts as the last
  message of `--output-format json`. Only the remote writer (399651475)
  drops subtypes.

So a subtype arrives when it has an event-queue emitter (or one of the two
converter cases) whose own conditions hold in a local session.

## Arrives: declared and pinned

Pinned by `tests/sdk/undeclared-system-frames.test.ts`, except the first
two rows, which have their own tests.

<!-- dprint-ignore -->
| Subtype | What provokes it | Emit site |
| --- | --- | --- |
| `ui_invalidate` | the mods engine's render version moved; arrives with no mod loaded (`tests/sdk/amend-allow.test.ts`) | 401844508 |
| `permission_check_status` | auto mode's safety check takes over about four seconds (`tests/sdk/permission-check-status.test.ts`) | 361098276 |
| `model_fallback` | the primary model fails (a 404 whose message is `model: <id>`; also repeated 529s, access refusals) and a fallback model exists | 370196145, 370354257 |
| `per_turn_effort_changed` | the API answers 400 naming `output_config` (per-turn effort refused); once per conversation | 364227364 |
| `dev_intent` | the assistant's Bash input matches iOS or Android tooling (`xcrun simctl …`), or a project scan finds an Xcode or Android project; the call need not run | 381214664, 387229377 |
| `vcs_state_changed` | a foreground Bash or PowerShell call commits, pushes, merges or rebases; a subagent's call too | 358088383 |
| `code_change_published` | a foreground Bash call's command matches `gh pr …` (or a push) and its output holds a pull-request URL; exit code 0 | 358082609 |
| `session_title_changed` | the session has a name at startup (the `title` option, a resumed named session) or is renamed; can precede `system/init` | 401061083 |

## Can arrive, not pinned

Decided (Anton, 2026-12-10): `peer_message_hold` and
`model_consent_fallback` stay unknown, so an arrival raises an
`unknown-frame` anomaly: there the user is missing something, and the
anomaly is the only sign. The others are unpinned frames
(`UnpinnedSystemFrame`, src/core/protocol/sdk-frame.ts): accepted by
subtype and ignored, and an SDK test that receives one fails. Open work:
`docs/follow-ups/undeclared-frames-unpinned.md`.

<!-- dprint-ignore -->
| Subtype | Condition | Why no test yet | Emit site |
| --- | --- | --- | --- |
| `ui_log` | a mod calls `$.ui.log`; the engine also logs plugin notices (plugins changed on disk, a hooks worker crashed) | the engine's own triggers are unconfirmed; a mod needs the mods derisk | 380411908 |
| `ui_toast`, `ui_status`, `ui_placed`, `ui_panes` | a loaded mod calls the matching `$.ui.*` function | needs a mod (`docs/follow-ups/mods-ui-engine.md`) | 401861947, 401862039, 401846377, 401845433 |
| `ui_scroll`, `ui_focus` | as above, and probably a client that has drawn the surface | unclear from the code | 401848196, 401848419 |
| `peer_message_hold` | a message from another Claude Code session is held by the receive policy: setting `crossSessionInbound: "hold"`, or a mode mismatch | needs two sessions and the cross-session inbox | 401388726 |
| `session_metadata` | key `artifacts` only: the session's list of published artifacts changes | needs a successful artifact upload | 359398788 |
| `model_consent_fallback` | a claude.ai subscriber asks for a model that needs usage credits not consented to | reads account state; a shim cannot script it | 370020390 |
| `feedback_draft_queued` | the model calls `SendFeedback`; the tool exists only with flag `tengu_juniper_relay` (default off) | the flag is server-side | 371115822 |

The gate shared by the `ui_*` frames (`Z()`, 401844396) is open in a local
SDK session by default: it needs stream-json output and the mods engine
switched on (`tengu_plugin_hooks_modules`, default true), and no attached
client. What keeps them away is the lack of a mod to call them.

## Needs an opt-in clauctl does not make

<!-- dprint-ignore -->
| Subtype | Opt-in | Emit site |
| --- | --- | --- |
| `turn_preempted` | `rapidFollowupPreempt: true` on initialize and flag `tengu_zippy_spindle` (default off); reason `restart` needs a remote transport | 369706712, 401584470 |
| `shell_cwd` | a PostToolUse matcher marked `replacedByFrame: "shell_cwd"` (sdk.mjs forwards the field; sdk.d.ts omits it) | 358804761 |
| `ui_notify`, `ui_notify_cancel` | env `CLAUDE_CODE_NOTIFICATIONS_HOST`, and a mod | 402044531, 402044623 |
| `post_turn_summary`, `task_summary` | a surface with the classifier's summary sink: entrypoint `claude-desktop`, Remote Control, or a cloud session | 369985437, 359398690 |
| `subagent_file_changes` | entrypoint `claude-desktop` and env `CLAUDE_CODE_JOYFUL_DOVE` | 360488648 |
| `instruction_size_warning` | entrypoint `claude-desktop` and flag `tengu_jolly_aurora` (default off) | 400880402 |

## Cannot arrive locally

<!-- dprint-ignore -->
| Subtype | Why | Site |
| --- | --- | --- |
| `api_error` | internal message; the converter sends `api_retry` in its place | 362557917 |
| `turn_duration` | built by the REPL and for parked background agents; dropped by the converter | 365879340 |
| `stop_hook_summary` | yielded by the query loop after Stop hooks ran, then dropped by the converter; in the session file only | 370000849 |
| `memory_saved` | needs `appendSystemMessage`, which only the REPL supplies | 369623533 |
| `agents_killed`, `away_summary`, `scheduled_task_fire`, `permission_retry` | built only by the interactive REPL | 381966349, 383447162, 413386168, 411418433 |
| `thinking` | no code builds it | — |
| `task_list_statuses` | no code builds it in this build | — |
| `file_snapshot` | cloud environments only (`CLAUDE_CODE_ENVIRONMENT_KIND`), and a session-file row | 364171159 |
| `upgrade_relay_marker` | a session-file line of the cloud turn handoff, not a stream frame | 420247624 |
| `turn_handoff_available`, `inherited_asks_settled`, `late_allow_not_run` | a cloud worker (`--sdk-url`, remote transport) | 399576878, 370095617, 401304056 |
| `file_attachments_missing` | input that came through a remote transport or Remote Control | 380300601 |
| `cloud_session_delta` | written by the client of a cloud-hosted session | 402623596 |

## Other things the reading turned up

- A host reading session files meets `stop_hook_summary`, `turn_duration`
  and `memory_saved` rows in camelCase; nothing in the CLI writes their
  snake_case frame shape.
- `model_fallback` has a session-file twin: a `system` entry with the
  frame's uuid (pinned by tests/sdk/undeclared-system-frames.test.ts).
  The startup variant, sent when a third-party provider lacks the model
  (401636396), takes a fresh uuid and by the code writes no entry. So the
  frame's twin expectation is `possible`
  (src/core/agent-state/stream-classification.ts). None of the other five
  pinned frames has a twin (pinned by the same test).
- Read from the code and not pinned: after `model_fallback`, the primary
  model is tried again on the next turn; `dev_intent` is sent once per
  kind per conversation, and the Bash call need not run; a
  `session_title_changed` follows each rename.
- Every frame carries `written_at`, which our frame types leave out.
- `sdk.mjs` 0.3.337 has two `Query` methods `sdk.d.ts` omits:
  `renameSession` and `decideHeldPeerMessage`.
- `Gs` drops every frame inside a "comparison fork" scope (`j_()`,
  347906388); not investigated.
