# Tool roster findings (claude 2.1.332)

Why tools are present in or absent from the session that
`scripts/claude-tools/capture.ts` captures. `scripts/claude-tools/roster-drift.ts`
(`EXPECTED_ABSENT`) mirrors the second table; its drift report names any
listed tool that does get captured, and any `BUILTIN_TOOL_NAMES` entry missing
without a reason. Offsets are byte offsets into the bundled 2.1.332 binary
(`node_modules/@anthropic-ai/claude-agent-sdk-linux-x64/claude`).

## WebFetch

The web-fetch-agent flag (offset 341724941) is
`CLAUDE_CODE_WEB_FETCH_AGENT ?? (… && gate tengu_clever_orbit)`. When the flag
is on, `getTools` removes WebFetch from the main thread (349297771), and a
built-in web-fetch agent fetches instead.

The capture's config dir had the gate cached as true; `~/.claude.json` has it
false. Sessions with `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` never fetch
gates, so they read the gate's compiled-in default, false in 2.1.332
(341724984), and keep WebFetch. That default decides when the rollout
reaches every session; the update skill rechecks it each bump.

`capture.ts` pins `CLAUDE_CODE_WEB_FETCH_AGENT=1` in every run (Anton,
2026-11-27: publish the roster the rollout heads to). WebFetch is captured
only from the web-fetch agent, and the main thread's WebFetch goes
unchecked. A flag-off phase would guard only the main thread's description:

- The input schema, all `generated.ts` uses, is one context-free getter on
  the tool (near 342282319), the same in every thread.
- The description is built per thread (337871086). It depends on the
  model, the thread's tool pool and session flags. In the 2.1.332 capture
  the haiku web-fetch agent's copy matched the main thread's, and nothing
  in clauctl reads it.

| Probe                                        | WebFetch present?              |
| -------------------------------------------- | ------------------------------ |
| Fresh config dir                             | yes                            |
| Cached gate true (with or without the proxy) | no                             |
| `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1` | yes                            |
| `CLAUDE_CODE_WEB_FETCH_AGENT=0`              | yes                            |
| `claude -p` with the gate cached             | no (a web-fetch agent appears) |

## Expected absent in an SDK capture session

Linux, no MCP servers or plugins.

| Tool                                                              | Why it is absent                                                       | Offset    |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------- | --------- |
| Glob, Grep                                                        | replaced by find/grep via Bash on non-Windows hosts                    | 340227933 |
| TaskCreate, TaskGet, TaskList, TaskUpdate                         | legacy models, background jobs or `CLAUDE_CODE_ENABLE_TODO_TOOLS` only | 345333120 |
| TodoWrite                                                         | the Task tools' condition plus `CLAUDE_CODE_ENABLE_TASKS=false`        | 349172833 |
| ListMcpResourcesTool, ReadMcpResourceTool, ReadMcpResourceDirTool | added per MCP server that declares resources                           | 370662171 |
| WaitForMcpServers                                                 | only while an MCP server is pending                                    | 342631953 |
| LSP                                                               | only once a plugin's LSP server has connected                          | 349214741 |
| PowerShell                                                        | Windows, or `CLAUDE_CODE_USE_POWERSHELL_TOOL`                          | 337396397 |
| Artifact                                                          | off for SDK entrypoints unless `CLAUDE_CODE_ARTIFACT`                  | 337634818 |
| SendFeedback                                                      | off for SDK entrypoints                                                | 349081299 |
| EndConversation                                                   | gate `tengu_umber_kestrel`, CLI entrypoint only                        | 360809275 |
| ClaudeDesign                                                      | gate `tengu_omelette_fouet`                                            | 349741928 |
| ShareOnboardingGuide                                              | gate `tengu_flint_harbor_share`                                        | 343281800 |
| SetGoal                                                           | interactive sessions only, gate `tengu_propose_goal`                   | 359419377 |
| SendUserMessage                                                   | brief mode only                                                        | 349138440 |
| SendUserFile                                                      | remote or bridge sessions only                                         | 374879706 |
| ReadNotifications                                                 | remote or bridge sessions only                                         | 348884617 |
| ShowOnboardingRolePicker                                          | `CLAUDE_CODE_REMOTE` (Cowork) only                                     | 349110008 |
| OfferChromeSetup                                                  | hosts that render the Chrome setup offer only                          | 328868004 |
| Projects                                                          | `CLAUDE_PROJECT_UUID` with the `allow_projects_tool` policy only       | 374767798 |
| propose_skills                                                    | remote skill proposals only                                            | 374925759 |

## Telemetry variables (2.1.337, 2026-12-09)

`DISABLE_TELEMETRY`, `DO_NOT_TRACK` and
`CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` each turn the feature-gate
client off (`uk()`, 347778021 in the 2.1.337 binary; `xd()`, 351091000).
Every gate then reads its compiled-in default and the disk cache is not
read (see "The web-fetch agent", gate reads). 2.1.332 has the same chain.

Two captures of 2.1.337 on the same account, 2026-12-09, differing only
in `DISABLE_TELEMETRY=1`:

- With it, four tools are absent: `McpTaskCheck` (gate
  `tengu_fuzzy_teapot`), `PushNotification`
  (`tengu_kairos_push_notifications`), `SendToProject` and
  `SendToProjectContext` (`tengu_amber_tributary_dotterel`). Each gate's
  default is false. `CronCreate` describes `durable` as persisting to
  `.claude/scheduled_tasks.json`; with gates on it says durable has no
  effect.
- Without it, the roster and every input schema equal the 2.1.332
  capture.

The variable reached the capture from the invoking session's
settings.json `env`. capture.ts's `scrubbedEnv` now drops all three.

## The web-fetch agent (2.1.332)

When the flag is on, nothing named WebFetch is left on the main thread:
pages are fetched by `Agent` with `subagent_type: "web-fetch"`, a built-in
agent definition.

- Flag (341724941): `CLAUDE_CODE_WEB_FETCH_AGENT ?? (first-party API && !diskless && gate tengu_clever_orbit)`.
  It takes effect (341725030) unless `CLAUDE_CODE_SIMPLE` or
  `CLAUDE_CODE_DISABLE_WEB_FETCH` is set. It also requires the
  `allow_web_fetch` policy and the default built-in agent set: no
  `CLAUDE_AGENT_SDK_DISABLE_BUILTIN_AGENTS` in an SDK session, and no
  coordinator mode.
- Removal (342312512, used by getTools at 349297771): WebFetch is filtered out
  only when this context could reach the agent. That means it has the
  Agent tool, its depth is below the maximum spawn depth, Agent is not
  denied, `web-fetch` is allowed, and `web-fetch` is the built-in
  definition. A subagent without Agent (Explore, Plan) or at maximum
  depth keeps WebFetch.
- Definition (342468922): `tools:[WebFetch]`, `maxTurns:15`,
  `omitClaudeMd:true`. The model is `"haiku"` on first-party subscriber
  plans (pro/max/team) unless gate `tengu_nimble_wren` is false (it
  defaults to true). Otherwise the agent inherits the parent's model.
- Inside the agent, WebFetch returns the raw page (mode `agent_raw`,
  342301409; formatter at 342277136), up to 48000 characters (`mw-2000`,
  where `mw=50000`). When the page is longer, the agent gets the first
  40000 characters verbatim plus a summary of the rest, at most 8000
  characters, written by the secondary model. Outside the agent,
  WebFetch returns the secondary model's answer to `prompt`.
- The main thread sees the agent's line in the agent-type listing
  (`- web-fetch: <whenToUse> (Tools: WebFetch)`, about 476 o200k tokens)
  and gets only the agent's report as the Agent result. The agent's
  system prompt says "the caller never sees the page content, only your
  report".
- Gate reads: with `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` set,
  GrowthBook is disabled (`kd()`, 333018735). A gate read then returns
  its default (source `"disabled"`, 332679262) without reading the disk
  cache, unless `CLAUDE_CODE_GB_DISK_CACHE_WHEN_TELEMETRY_OFF` is set.
- Rollout: the same organization cached `tengu_clever_orbit` false in
  `~/.claude.json` (fetched 2026-10-27) and true in the parity config dir
  (fetched 2026-11-27). Neither cache lists it in `cachedExperimentData`,
  so no experiment exposure is logged for this account.

## Tools only subagents get

- SubagentHandback (348693086, appended at 348466134): the subagent
  gets it when all of these hold. Otherwise the skip reason in
  parentheses is logged.
  - The spawner opted in (`no_opt_in`): the Agent tool passes
    `handbackOptIn: !fork` (348840353), so every non-fork spawn opts in.
    A second spawn path (348744422) passes `!(… || isObserver)`, so
    observer agents never opt in.
  - It is not a fork (`exact_tools`) and has no structured-output
    schema (`schema`).
  - No other tool already takes the name (`name_taken`).
  - The spawner's permission mode is `auto` (`spawner_mode`).
  - Handback is switched on (`switched_off`, 334930848): mode `auto`,
    no `CLAUDE_CODE_EVAL_CONFINED`, and then, in order:
    `CLAUDE_CODE_DISABLE_SUBAGENT_HANDBACK` unset, env
    `CLAUDE_CODE_SENDMESSAGE_HANDBACK`, gate `tengu_lively_waffle`
    (default true; cached true in both config dirs, 2026-11-27).

  It is `alwaysLoad`, so it appears in the subagent's first request.
  `renderToolUseMessage` returns null (348696637), and the TUI drops a
  tool-use row whose message is null (365734238). So claude never shows
  the call; the parent sees the report as the Agent result.
- ObserverReport (348698875): observer agents only. Not in
  `BUILTIN_TOOL_NAMES`; not captured.
- StructuredOutput (335727341): sessions with an output schema
  (SDK `outputFormat`, structured-output agents). Its input schema is
  the session's output schema, so there is no fixed schema to capture.
  Not in `BUILTIN_TOOL_NAMES`.
- Forks get the parent's exact tool list (`exact_tools`). Explore, Plan,
  general-purpose and the web-fetch agent get subsets of the parent's
  pool, plus SubagentHandback.

## Bash's description and the permission mode (2.1.332)

Of the captured tools, only Bash's description reads the permission mode
(found by reading every tool prompt that receives the permission context,
and every read of the auto-mode-active flag). In `auto` (and
`bypassPermissions`) mode it drops one bullet:

> - IMPORTANT: Avoid using this tool to run `cat`, `head`, `tail`, `sed`,
>   `awk`, or `echo` commands, unless explicitly instructed or after you have
>   verified that a dedicated tool cannot accomplish your task. Instead, use
>   the appropriate dedicated tool as this will provide a much better
>   experience for the user.

(On hosts with Glob and Grep the list also names `find` and `grep`; the
full prompt, which models without the lean prompt get, replaces its
longer "Avoid using this tool…" block and dedicated-tool list by the single
"Communication: Output text directly" bullet.)

- The schema builder (341734121) passes Bash's prompt a "trimmed" flag
  (341734594; Bash's `prompt` at 345982139 forwards it to the lean
  prompt, 341712590, which drops the bullet at 341712852, and the full
  prompt, 341716269, which drops its block at 341720197).
- The flag (341700438) is `(auto mode active || session bypass mode ||
  bypass-auto-switch held) && assignment`. The assignment (333893996) is
  `CLAUDE_CODE_THRIFTY_SONIC` if set, else per main-loop model
  (333893830): forced on models with the Opus 5.5 or Fable 5.1 prompt
  bundle, a cohort of gate `tengu_thrifty_sonic` on Opus 5, off otherwise.
  So on other models (haiku) the mode changes nothing.
- It is pinned per session: the flag is stored with `??=` in the
  session's pinned-values object (332011071) on its first read, and the
  tool-definition cache key (341736756) does not include it. Switching
  mode mid-session (shift+tab, SDK `setPermissionMode`) therefore leaves
  the tools block unchanged; the mode the session's first tools build saw
  decides. Not yet observed live: start a session in default mode through
  the capture proxy on the capture's model, switch to `auto`, send a
  second prompt; capture-addon.py would report Bash's change as schema
  drift within the source.
- The other tool prompts that receive the permission context are
  Agent's (it reads only deny rules, for fork availability) and REPL's
  (not enabled in a capture session). The capture's `default-mode-roster`
  phase checks every main-thread tool, deferred ones included.

## Subagent capture (2.1.332, 2026-11-27)

The 2026-11-27 run's supplementary phases ran in `auto` mode and spawned a
general-purpose agent and then the web-fetch agent, both on haiku; its
roster phases ran in the default mode. The roster and `subagent` phases
ran the web-fetch flag off, the `web-fetch-agent` phase on. A subagent's
requests carry `x-claude-code-agent-id`; the main thread's don't.

<!-- dprint-ignore -->
| Phase, thread                    | Tools                                                                                                                                             | Copies differing from the default-mode main thread's |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| subagent, main (`auto`)          | Agent, AskUserQuestion, Bash, DeferredToolPlaceholder, Edit, ListAgents, Read, ReportFindings, ScheduleWakeup, Skill, ToolSearch, Workflow, Write | Bash (`description`)                                 |
| subagent, general-purpose        | Agent, Bash, DeferredToolPlaceholder, Edit, ListAgents, Read, ReportFindings, Skill, SubagentHandback, ToolSearch, Write                          | Bash (`description`)                                 |
| web-fetch-agent, main (`auto`)   | as the subagent phase's main thread                                                                                                               | Bash (`description`)                                 |
| web-fetch-agent, web-fetch agent | SubagentHandback, WebFetch                                                                                                                        | WebFetch (`defer_loading` only)                      |

Tools are those in the thread's requests (loaded or loaded through
ToolSearch), not its deferred roster. The server-side `advisor` tool
appears in every thread and is not listed.

- Bash's description differs in the `auto` runs, on the main thread and
  in the subagent alike: the bullet above (mode is the only setting they
  change for the main thread).
- The `auto` main thread's up-front tools are the default mode's.
- The Agent tool's description is the same with the web-fetch flag on.
- The web-fetch agent's WebFetch has the same description and input
  schema as the main thread's flag-off copy. The web-fetch agent loads it
  up front; the main thread defers it.
- The general-purpose subagent gets no ScheduleWakeup, Workflow or
  AskUserQuestion among its loaded tools.

## What `tool-schemas.json` records

`capture.ts` runs four phases (`tool-schemas.ts`'s `CapturePhase`), each
marking its requests with `x-clauctl-capture-phase` (through
`ANTHROPIC_CUSTOM_HEADERS`): `auto-mode-roster` and `default-mode-roster` load the
main thread's tools in `auto` and the default mode; `general-purpose-agent` and
`web-fetch-agent` spawn their subagents in `auto` mode, which
SubagentHandback needs. There is no default-mode subagent phase.

- `model`: every thread runs on `CAPTURE_MODEL` (`claude-opus-5-5`; the
  subagents through the Agent call's `model "opus"`, which overrides the
  web-fetch agent's haiku), because descriptions and rosters depend on
  the model (the section above). The capture fails on a thread whose
  tool-carrying requests used another model. Observed 2026-11-28: on
  Opus 5.5 the general-purpose subagent gets no ListAgents or
  ReportFindings, which it had on haiku (the table below); not traced in
  the binary.

- One definition per tool: the wire definition without `defer_loading`,
  from the main thread in `auto` mode when it
  carried the tool, else from the first subagent that did.
  SubagentHandback's is the general-purpose agent's; WebFetch's is the
  web-fetch agent's.
- `descriptionVariants`: each other thread and mode whose copy has a
  different description, as `{ thread, permissionMode, description }`
  (expected: Bash on `main` in `default`). A copy that differs in
  anything else, its input_schema included, fails the capture, as does a
  thread whose phases disagree on a tool.
- `capturedIn`: each thread whose `auto`-mode requests carried the tool,
  in the order `main`, `general-purpose`, `web-fetch`, as
  `{ thread, isDeferred }`. The capture fails if the main thread's tools
  or their deferral differ between the modes. A tool that a thread lists
  in its deferred roster but never loads has no entry for that thread.
- Expected with the flag pinned on: SubagentHandback and WebFetch are the
  only tools without `main`. Both are loaded up front in their
  subagents, WebFetch only in `web-fetch`. The main thread's deferred
  roster has no WebFetch, so the roster phases don't load it.
