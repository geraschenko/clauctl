# Spec: hook events phase A — the SDK suite

> Status: **phase A of docs/specs/hook-events.md.** Design approved by
> Anton 2026-11-03; references, diffs, generated literals and the
> renames approved 2026-11-04. Implemented and approved 2026-11-04
> (complete). Findings: docs/derisk/hook-events/FINDINGS.md.
>
> The user manages all git operations; implementing agents must not
> commit, stage, or otherwise mutate git state.

# SPEC

## Problem

The derisk probes (docs/derisk/hook-events/) showed what each hook output
becomes under the SDK, but they only write captures for a person to
read. Nothing fails when an SDK bump changes that behaviour. Phase B
chooses policy keys against this behaviour, so it must be pinned by
tests whose expected values a reader can review.

## Success criteria

- `npm run test:sdk` runs a suite in tests/sdk/hook-events/ that pins,
  for each event that fires under the SDK and each output kind, as
  literal expected values:
  - the session entries written, with their `hookName`, `hookEvent`,
    `toolUseID` and payload, in transcript order among the prompts,
    assistant messages, tool calls and tool results (so where each entry
    sits relative to the call's result and the turn), for the main
    transcript and each subagent's;
  - the hook text that reaches the agent: the lines each request carries
    beyond any earlier one, with their carrier (when the agent is first
    told something, not what a later request drops);
  - the frames streamed: one line per hook run that streams frames
    (some events' runs stream none), and every other frame
    that carries hook output or ends a turn.
- **References and diffs.** Each scenario has a reference: the same
  scenario run with `answeredEvents: []`, so every hook the scenario
  triggers is logged but outputs nothing beyond hook.ts's fixtures.
  - A reference test pins its run's whole projection.
  - Every other test pins only its difference from its reference, as a
    git-style diff per section.
  - So a test shows exactly what its output kind did, and a change to
    the session's skeleton shows once, in the reference.
- The suite covers:
  - **the common session** (`commonSessionScenario`): one ordinary
    session that fires the common events (FINDINGS.md "Which events
    fire"). It runs once per output mode: additional-context, stdout,
    system-message, exit1.
  - **exit 2 once per event the common session fires**, answered on
    that event only, so each test shows whether and how that event
    blocks.
  - **the triggers** (`TRIGGERS`): one small session per event the
    common session never fires. Each runs in every output mode
    (additional-context, stdout, system-message, exit1, exit2),
    answered on the trigger's events only:
    - Setup (init and maintenance);
    - Notification (a slow permission prompt);
    - ConfigChange;
    - FileChanged;
    - Elicitation and ElicitationResult (with their Notification);
    - WorktreeCreate;
    - PermissionDenied;
    - StopFailure.

    In exit2 mode a trigger with several events runs once per event,
    answering only that one, since blocking one can stop the next from
    firing.
  - **what can't happen under the SDK.** Each test also pins the
    evidence that its trigger was attempted (the CLI's answer):
    - DirectoryAdded doesn't fire (`/add-dir` is unavailable);
    - TaskCreate stays disabled with `CLAUDE_CODE_ENABLE_TASKS` and
      `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS` set;
    - PermissionDenied doesn't fire on a `canUseTool` deny or in
      `dontAsk` mode (clauctl's own denials go through `canUseTool`).

    These keep their whole projection: their point is the absence, not
    a difference.
- **The literals are generated and reviewed as a diff.**
  `npm run test:sdk:update-hook-literals` reruns every case and rewrites
  the test files and references.ts, all under
  tests/sdk/hook-events/generated/. After an SDK bump, `git diff` shows
  the behaviour change for review. Nobody edits a literal by hand.
- tests/sdk/hook-events/README.md explains:
  - what a test is;
  - how to read a `HookRunTimelines` and a diff;
  - the coverage table;
  - the hook model: when hooks run, what becomes a frame, an entry, or
    request text.

  tests/sdk/hook-events/AGENTS.md holds agent guidance: regenerate
  rather than edit literals, and wait for hooks that fire after a
  turn's result before ending the input.
- The command hook and the session runner live in tests/sdk/hook-events/.
  The probes import them, and still write their captures to
  docs/derisk/hook-events/runs/.
- No product code changes.

## Example

The common session's reference pins whole timelines. The
additional-context test pins its diff, in which PostToolUse's entries
sit after the call's result:

```ts
assert.deepEqual(CASES["output-kinds/additional-context"].observe(run, REFERENCES), {
  transcript: [
    "@@ -1,11 +1,32 @@",
    // … SessionStart's, UserPromptSubmit's and PreToolUse's entries
    "  tool_result toolu_ok ok (Bash completed with no output)",
    '+ hook_success PostToolUse:Bash PostToolUse toolu_ok {"content":"",…}',
    '+ hook_additional_context PostToolUse:Bash PostToolUse toolu_ok {"content":["CTX-PostToolUse"]}',
    // … the rest of the hunk, then later hunks
  ],
  // … requests, frames: their diffs from the reference
});
```

## Line grammar

**Normalization.** Every projected line is normalized against
`RunPaths`, and a `toolu_…` id, which the scripted replies choose, stays.
The placeholders:

- `<hook-command>`: the hook command line, which `/compact`'s output
  names;
- `<hook-log>`, `<config>`, `<cwd>`;
- `<project-key>`: the cwd's project key, which the compaction summary
  names;
- `<uuid>`: a uuid, keeping its prefix (`hook-<uuid>`);
- `<agent-id>`: a subagent's id (`a` and 16 hex digits);
- `duration_ms: <ms>`: in the Agent call's result.

Text is kept whole. It is JSON-quoted when it holds a newline or is
empty.

`transcriptTimeline`, one line per entry it keeps:

- `user <text>`: a user message's text (prompts, and user messages the
  CLI writes, such as Stop's exit-2 stderr);
- `assistant text <text>`, `assistant tool_use <id> <name>`: one line
  per content block;
- `tool_result <id> ok|error <text>`;
- `compact_boundary`;
- `<attachment type> <hookName> <hookEvent> <toolUseID> <payload>` for
  every `hook_*` attachment: the payload is the attachment's other
  fields as JSON, without `command` and `durationMs` (they vary per run
  and name the hook command, which the test registered).

`agentVisibleHookText`, one line per text line of the request that
carries a hook tag (`CTX-`, `OUT-`, `SYS-`, `ERR2-`, `ERR1-` and the
event), in request order: `<carrier> <line>`. The carrier is one of:

- `system` (the system prompt);
- `system-block` (a system text block in the messages);
- `reminder` (a user `<system-reminder>`);
- `user` (other user text);
- `tool_result`.

`HookRunTimelines.requests` keeps, per request, only the lines it
carries beyond any earlier request: a line counts when it occurs more
times than in any earlier request.

`frameTimeline`, one line per kept frame or hook run:

- `hook <hook_event> <hook_name> <outcome> <exit_code> <stdout> <stderr>
  <output>`: one hook run, its `hook_started` and `hook_response`
  merged by `hook_id`, at the response's position;
  - `hook <hook_event> <hook_name> unfinished` for a start without a
    response;
  - `hook <hook_event> <hook_name> unstarted …` for a response without
    a start;
- `hook_progress <hook_event> <stdout> <stderr> <output>`;
- `informational <level> <text>`;
- `permission_denied <tool_name> <tool_use_id>`;
- `user <text>` for a user frame that carries a hook tag (`/compact`'s);
- `result success <is_error> <result>` or `result <error subtype>
  <is_error> <errors as JSON>`.

`HookRunTimelines.frames` is one list per turn: the turn's lines
sorted, its result last. Concurrent hooks stream in either order:

- the parallel calls' chains;
- PermissionRequest beside the `canUseTool` decision;
- PostModelSwitch beside the next prompt's UserPromptSubmit.

The transcript pins order for hooks that write entries.

**Diff lines** (`timelinesDiff`):

- `timelineLines` flattens each section to lines:
  - a nested section's lines are prefixed with their index (`[2] …`);
  - `promptOutcomes` as `[i] <end>` or `[i] <end> rejected: <error>`;
  - `sessionError` as one line when set;
  - `calledEvents` one per line.
- Each differing section becomes hunks of `"  "` context, `"- "`
  reference-only and `"+ "` run-only lines, with one line of context.
- Each hunk opens with git's `@@ -start,length +start,length @@`
  header, which pins its position. Equal sections are omitted.
- A nested section's lists each open with an `[i]` line, so an empty
  list still counts.
- Frame pairing anomalies show as `unfinished`, `unstarted`,
  `restarted` or `answered-as`.

## Type design

tests/sdk/hook-events/elicit-server.mjs: the MCP server with an `ask`
tool calling `elicitInput`, moved from docs/derisk/hook-events/.

tests/sdk/hook-events/hook.ts: the command hook, moved from
docs/derisk/hook-events/hook.mjs. It is TypeScript so that lint and tsc
cover it. It runs as `node hook.ts <mode> <log path> [<answered events,
comma-separated>]`.

- It logs every call (`{key, first, input}`).
- With answered events it answers only their calls in `<mode>`, and
  only each key's first call; without, every event's.
- An empty list answers none (a reference).

Two fixture answers set up triggers, on calls the mode doesn't answer:

- SessionStart returns `watchPaths` naming `<cwd>/watched.txt` when that
  file exists (FileChanged's trigger);
- WorktreeCreate creates a git worktree and prints its path, which the
  CLI requires to enter it.

When WorktreeCreate is answered in a mode, it still creates the
worktree. Stdout mode prints the path as its stdout, and the other modes
print their own output, so the test pins what each does to
EnterWorktree.

Additional-context mode answers only the events whose
`hookSpecificOutput` type (sdk.d.ts) declares `additionalContext`:

```ts
type AdditionalContextEvent = Extract<
  NonNullable<SyncHookJSONOutput["hookSpecificOutput"]>,
  { additionalContext?: unknown }
>["hookEventName"];
/** Keyed by the SDK's type, so tsc fails when an event gains or loses
 *  the field. */
const ADDITIONAL_CONTEXT_EVENTS: Record<AdditionalContextEvent, true>;
```

tests/sdk/hook-events/run.ts: one session with hook.ts registered on
every event (shell-quoted command).

```ts
/** hook.ts's output modes: the kinds of hook output. */
export type HookMode =
  | "additional-context"
  | "stdout"
  | "system-message"
  | "exit2"
  | "exit1";

/** What a scenario's callbacks can see of the running session. */
export interface RunContext {
  cwd: string;
  /** Resolves once hook.ts has logged `event`. */
  waitForHook(event: HookEvent): Promise<void>;
}

export interface PromptContext extends RunContext {
  session: Query;
}

export interface ScenarioPrompt {
  text: string;
  /** Runs before the prompt is sent (a settings rewrite, setModel, …). */
  before?: (context: PromptContext) => Promise<void>;
}

export interface HookScenario {
  /** Names the scratch config dir. */
  name: string;
  mode: HookMode;
  /** The only events hook.ts answers in `mode`; absent: every event;
   *  empty: none (a reference). */
  answeredEvents?: readonly HookEvent[];
  setup?: (cwd: string) => void;
  prompts: readonly ScenarioPrompt[];
  reply?: ShimReply;
  /** Extra query options; `env` is merged into the base env. */
  options?: Options;
  /** Absent: allow everything. `undefined`: no callback. A factory, so
   *  the Notification trigger can hold a permission prompt until its
   *  hook fires. */
  canUseTool?: ((context: RunContext) => CanUseTool) | undefined;
}

/** How a prompt's `before` went: PreModelSwitch's exit 2 makes
 *  `setModel` reject. */
export type BeforeOutcome =
  | { kind: "done" }
  | { kind: "rejected"; error: string };

/** How a prompt's turn ended: its result, or none within the step
 *  timeout, which ends the run's input. */
export type PromptEnd = "result" | "timeout";

export interface PromptOutcome {
  /** Undefined for a prompt without `before`. */
  before: BeforeOutcome | undefined;
  end: PromptEnd;
}

/** The run's scratch paths, which projections normalize. */
export interface RunPaths {
  cwd: string;
  configDir: string;
  hookLog: string;
  /** hook.ts's command line, which `/compact`'s output names. */
  hookCommand: string;
}

export interface SubagentTranscript {
  agentId: string;
  entries: readonly SessionEntry[];
}

export interface HookRun {
  sessionId: string | undefined;
  paths: RunPaths;
  /** Every hook call, in order, as hook.ts logged it. */
  hookCalls: readonly HookCall[];
  /** The main session file. */
  entries: readonly SessionEntry[];
  /** In the order the subagents started. */
  subagentTranscripts: readonly SubagentTranscript[];
  frames: readonly SDKMessage[];
  /** /v1/messages requests (count_tokens excluded). */
  requests: readonly CapturedRequest[];
  /** One per prompt sent, in order; a timeout is the last. */
  promptOutcomes: readonly PromptOutcome[];
  /** What the query's iteration threw, if anything, prefixed with the
   *  session timeout when the run closed the session. */
  sessionError: string | undefined;
}

/** A line of hook.ts's log. */
export interface HookCall {
  key: string;
  /** Whether this is the key's first call (the one hook.ts answers). */
  first: boolean;
  input: HookInput;
}

export function runHookScenario(scenario: HookScenario): Promise<HookRun>;
```

run.ts also exports the scripted-reply helpers, typed:

- `scriptedReply(steps: readonly ScriptStep[]): ShimReply`;
- `ScriptStep {after; calls: readonly ScriptedCall[] | "error"}`;
- `messageStream`, `toolUse`;
- `API_ERROR`, `GATED_MODEL`, `HAIKU`, `SUBTASK_PROMPT`, `ELICIT_SERVER`.

tests/sdk/hook-events/scenarios.ts: the scenarios, shared by the cases
and the probes.

```ts
/** The ordinary session: parallel Bash calls, a subagent, a custom slash
 *  command, setModel, /compact. */
export function commonSessionScenario(
  name: string,
  mode: HookMode,
  answeredEvents?: readonly HookEvent[],
): HookScenario;
/** The events the common session fires. */
export const COMMON_SESSION_EVENTS: readonly HookEvent[];

/** A session set up for events the common session never fires. */
export interface Trigger {
  name: string;
  events: readonly HookEvent[];
  scenario: Omit<HookScenario, "name" | "mode" | "answeredEvents">;
}
export const TRIGGERS: { setupInit: Trigger; setupMaintenance: Trigger;
  notification: Trigger; configChange: Trigger; fileChanged: Trigger;
  elicitation: Trigger; worktree: Trigger; permissionDenied: Trigger;
  stopFailure: Trigger };
export type TriggerKey = keyof typeof TRIGGERS;
export function triggerScenario(
  trigger: Trigger,
  mode: HookMode,
  answeredEvents?: readonly HookEvent[], // default: trigger.events
): HookScenario;
export const UNFIRED: { addDir: HookScenario; tasks: HookScenario;
  deniedByCallback: HookScenario; deniedInDontAsk: HookScenario };
```

tests/sdk/hook-events/timeline.ts: pure projections and the diff.

```ts
export function transcriptTimeline(entries: readonly SessionEntry[], paths: RunPaths): string[];
export function agentVisibleHookText(request: CapturedRequest, paths: RunPaths): string[];
export function frameTimeline(frames: readonly SDKMessage[], paths: RunPaths): string[];

/** Everything a test pins about a run, normalized. */
export interface HookRunTimelines {
  promptOutcomes: readonly PromptOutcome[];
  sessionError: string | undefined;
  /** Distinct, sorted: which events fired. */
  calledEvents: string[];
  transcript: string[];
  subagentTranscripts: string[][];
  /** Per request, the hook lines beyond any earlier request. */
  requests: string[][];
  /** Per turn, sorted, the result last. */
  frames: string[][];
}
export function hookRunTimelines(run: HookRun): HookRunTimelines;

/** Each section of `timelines` as flat lines (see Line grammar). */
export function timelineLines(timelines: HookRunTimelines): Record<keyof HookRunTimelines, string[]>;
/** The sections where `run` differs from `reference`, as diff hunks. */
export type TimelinesDiff = Partial<Record<keyof HookRunTimelines, string[]>>;
export function timelinesDiff(reference: HookRunTimelines, run: HookRunTimelines): TimelinesDiff;

/** The tool_result block for `toolUseId` in the first request that
 *  carries one, normalized. */
export function toolResultBlock(requests: readonly CapturedRequest[], toolUseId: string, paths: RunPaths): unknown;
```

timelinesDiff uses the `diff` package (`diffArrays`), a new dev
dependency.

tests/sdk/hook-events/cases.ts: the coverage table in code.

```ts
/** Where the suite exercises an SDK hook event. */
export type EventCoverage =
  | { kind: "commonSession" }
  | { kind: "trigger"; trigger: TriggerKey }
  | { kind: "unfired"; unfired: keyof typeof UNFIRED }
  | { kind: "untested"; reason: string };
/** Keyed by the SDK's HookEvent, so tsc fails when an SDK bump adds an
 *  event the suite doesn't place. */
export const EVENT_COVERAGE: Record<HookEvent, EventCoverage>;
```

tests/sdk/hook-events/cases.test.ts (hand-written, live-gated by its
imports, so it runs under `npm run test:sdk`): `EVENT_COVERAGE`'s
common-session events are `COMMON_SESSION_EVENTS`; a trigger entry's
event is among its trigger's `events`; every event a trigger answers is
covered by the common session or a trigger.

```ts
/** The references the diff cases compare with. */
export interface References {
  commonSession: HookRunTimelines;
  triggers: Record<TriggerKey, HookRunTimelines>;
}
/** One test: its scenario and what it pins of the run. */
export interface SuiteCase {
  /** The test file, relative to tests/sdk/hook-events/generated/. */
  file: string;
  title: string;
  scenario: HookScenario;
  /** The value the test compares with its literal. */
  observe(run: HookRun, references: References): unknown;
}
/** Keyed by `<file stem>/<title>`. */
export const CASES: Readonly<Record<string, SuiteCase>>;
/** The reference cases, keyed like References. */
export const REFERENCE_CASES: { commonSession: SuiteCase; triggers: Record<TriggerKey, SuiteCase> };
```

What each kind of case observes:

- a reference: `hookRunTimelines(run)`;
- a diff case: `timelinesDiff(reference, hookRunTimelines(run))`;
- the PermissionDenied cases: `{timelines, deniedToolResult}`, with
  `timelines` the diff;
- the unfired cases: `hookRunTimelines(run)`, plus `deniedToolResult`
  for the two deny cases.

tests/sdk/hook-events/generated/references.ts:
`export const REFERENCES: References`.

tests/sdk/hook-events/update-literals.ts, run as
`npm run test:sdk:update-hook-literals [file prefix]`:

1. runs the reference cases and writes references.ts;
2. runs the other cases (or only those under the prefix) against the
   new references;
3. writes each test file whole.

Each generated file has a header naming the generator and cases.ts. Its
tests read:

```ts
test("additional-context", async () => {
  const suiteCase = CASES["output-kinds/additional-context"];
  const run = await runHookScenario(suiteCase.scenario);
  assert.deepEqual(suiteCase.observe(run, REFERENCES), { … });
});
```

Test files (tests/sdk/hook-events/generated/; a `SuiteCase.file` and
a generator prefix are relative to it):

- `references.test.ts`: the common session and each trigger with
  `answeredEvents: []`;
- `output-kinds.test.ts`: the common session per mode;
- `exit2/<event>.test.ts`: one per common-session event;
- `triggers/<trigger>.test.ts`: each trigger in every mode;
- `unfired.test.ts`.

Each file holds a case per output mode or per event. There are 18 exit-2
sessions and 47 trigger sessions, and one file per event or trigger
keeps each file under the 1000-line ceiling.

docs/derisk/hook-events/session.mjs keeps only `writeRun`, which
writes a `HookRun` to `runs/<name>/` as one JSON file per field.
probe.mjs and triggers.mjs build their scenarios from scenarios.ts.

## Data flow

`runHookScenario` starts the answering shim with `scenario.reply`, a
scratch config dir and a cwd (`scenario.setup` prepares it). It then
runs a `query` with hook.ts registered on all of `HOOK_EVENTS` through
flag settings.

It feeds the prompts one at a time, each after its `before`, and the
next after the previous result.

- The runner does not rely on matching results to prompts, so a step
  timeout ends the input: the runner sends no further prompt, records
  `timeout`, and `promptOutcomes` is shorter than `prompts`. A late
  result can then end no other prompt.
- When the session ends, the prompt still waiting is released, and no
  further `before` runs.

It then reads hook.ts's log and the session files and returns them with
the frames and the shim's requests. A case's `observe` projects the run
through timeline.ts, against the committed references. The test
compares the result with its literal. update-literals.ts writes the same
values as literals.

## Cost

83 CLI sessions, about a minute in parallel:

- 10 references (the common session and 9 triggers);
- 4 output modes and 18 exit-2 sessions of the common session;
- 9 triggers (Setup twice) × 5 modes, plus separate exit-2 sessions for
  the elicitation trigger's three events;
- 4 unfired cases.

The shim answers every request, so they use no API usage. A
Notification session holds its permission prompt until the Notification
hook fires, which the CLI does after 6000 ms.

## Edge cases and non-goals

- Uuids, scratch paths, agent ids and durations differ per run: the
  line grammar normalizes them.
- **Concurrent hooks** stream their frames in either order, so frames
  are sorted per turn (Line grammar).
- **StopFailure fires after its turn's error result.** Its trigger sends
  a second prompt once StopFailure is logged, so the hook doesn't race
  the session's teardown.
- Non-goals: phase B (keys, preset, entry types); CwdChanged and
  WorktreeRemove (unexplained, FINDINGS.md); callback hooks.

# IMPLEMENTATION IDEAS

- `waitForHook` in session.mjs polls the hook log every 200 ms. The log
  is the condition to await: watch the file (`fs.watch`) and resolve on
  the event's line, with the timeout as the bound.
- timeline.ts is pure, but tests under tests/sdk/ run behind the live
  gate; its behaviour is pinned through the suite's literals rather than
  a unit test of its own.
- The SDK declares an `SDKPermissionDeniedMessage` frame
  (`system`/`permission_denied`); `frameTimeline` keeps it, so the
  PermissionDenied tests show whether it streams.

# WORK LOG

**Instructions**: Update this section during each work session. Add new tasks, mark completed ones with [x], document decisions and problems encountered.

- [x] 2026-11-03: spec written; reviewed with a fresh-context reviewer
      (pictl 856ac8cf, archived; prompt it again to review the
      implementation). Anton's decisions: exit 2 per round-1 event (a);
      PermissionDenied non-firing pinned; round-2 triggers in every
      mode; Notification awaited rather than slept. Awaiting Anton's
      final review before implementation.
- [x] 2026-11-03: Anton approved; tests/sdk/AGENTS.md added (a
      `ShimReply` sees the CLI's non-streaming requests).
- [x] Task 1: move hook.mjs (answered events, fixture answers, output modes only),
      elicit-server.mjs and the runner into tests/sdk/hook-events/
      (run.ts, typed); session.mjs keeps writing captures; re-run both
      probes and compare the captures with the derisk runs. Moved and
      typed; the tracer (probe.mjs additional-context) ran end to end.
      Compared with the derisk captures (hook-call events, hook
      attachments): round 1's attachments match in every mode; the
      triggers differ only as expected (they now answer their own events
      only, so Stop no longer loops; worktree in additional-context mode
      prints no path, so EnterWorktree fails). Two orders vary between
      runs: PostModelSwitch against the next prompt's UserPromptSubmit
      (both orders in the derisk and new runs), and in elicitation
      PermissionRequest against Elicitation.
- [x] Task 8: renames (`commonSessionScenario`, `COMMON_SESSION_EVENTS`;
      "round" leaves the suite).
- [x] Task 9: timeline.ts: frame line per hook run, request deltas,
      `timelineLines`, `timelinesDiff` (`diff` package).
- [x] Task 10: cases.ts, update-literals.ts (npm script), generate
      references.ts and the tests; three stability runs: 83/83 each;
      `npm run ready` passes.
- [x] Task 11: README.md and AGENTS.md in tests/sdk/hook-events/. The
      generator runs `npm run fmt` itself, so that `-- <prefix>` reaches
      it. A prefix regeneration reproduced references.ts and
      stop-failure.test.ts byte for byte.
- [x] Task 12: `npm run ready`; review. Reviewer round 3 (forced
      fixes): `@@` hunk headers (git's numbering, an empty range by the
      line before it), `[i]` list lines so empty lists show, frame
      pairing anomalies, render-all-then-write generation with stale-file
      removal, duplicate case keys throw, README overstatements. The
      request-delta criterion was narrowed instead of changing the design.
      Left speculative: `triggerScenario`'s naming, an unfinished hook
      keeping its turn, unit tests for the diff. Approved; regenerated;
      83/83 three times; `npm run ready` passes.
- [x] Task 13 (Anton, 2026-11-04, from reviewer 85f89123): coverage
      checks for SDK bumps: `EVENT_COVERAGE` (cases.ts) and
      cases.test.ts; `ADDITIONAL_CONTEXT_EVENTS` keyed by the SDK type
      (hook.ts). Generator preconditions: rejected (the references diff
      shows a trigger's event leaving `calledEvents`). Projection unit
      tests: deferred. Done: each check fails on its mutation (an
      entry removed from either record fails tsc; Notification relabelled
      fails cases.test.ts); the suite passes 86/86; ready passes.
- [x] Critical review (reviewer 856ac8cf), with these forced fixes:
  - StopFailure is synchronized (Tensions).
  - The runner's lifecycle and `waitForHookCall`'s error paths are
    fixed (Implementation-Time Decisions).
  - The two negative PermissionDenied tests now also assert
    `toolResultBlock`.
  - Two files' `./../harness.ts` imports are fixed.

  Left speculative:
  - **hook.ts's read-check-append isn't atomic.** It only matters for
    two concurrent calls with the same key, and keys include the tool
    use id. Three stable runs show no double answer.
  - **A block mixing a reminder with user text** would be classified
    whole. No capture has that shape.
  - **A probe and a test running the same scenario** concurrently would
    share a config dir.
- [x] Tasks 3–6: literals generated by a one-off script (/tmp/hook-gen.ts,
      not committed: the literals are the expectations, not a
      regenerated capture), then the suite run twice more (three runs in
      all). First stability runs: `before: undefined` missing from the
      literals (fixed in the generator), the project key leaking into
      the compaction summary, and hook frames interleaving (Tensions).
- [x] Task 7: FINDINGS.md points at the suite; it records the races, the
      `dontAsk` permission_denied frame and StopFailure's throw.
- [x] Task 2: timeline.ts.

## Tensions

- **The hook command leaks into `/compact`'s output.** Its stdout names
  each PreCompact/PostCompact hook by its command line, which holds the
  repo path. `RunPaths` gained `hookCommand`, normalized as
  `<hook-command>`; the line grammar gains that placeholder.
- **Four test files would pass the 1000-line ceiling** (Anton's global
  rule: about 1000 lines per file). One session projects to about 190
  lines, so the 18 exit-2 sessions and 47 trigger sessions are split one
  file per event or trigger. Now in the SPEC.
- **Scenario definitions are shared data, not in the type design.**
  output-kinds and exit2 both run the common session, and the probes run
  the same scenarios, so they live in scenarios.ts
  (`commonSessionScenario`, `COMMON_SESSION_EVENTS`, `TRIGGERS` with
  `triggerScenario`, `UNFIRED`), which
  the probes import rather than keeping their own copies. run.ts also
  exports `ScriptStep`/`ScriptedCall` (scriptedReply's typed steps) and
  `ELICIT_SERVER`. `TRIGGERS` is keyed by name and
  `triggerScenario(trigger, mode, answeredEvents = trigger.events)`
  builds one scenario, so a test names its scenario rather than
  indexing a list.
- **timeline.ts gained `hookRunTimelines(run)`** (every projection plus
  the normalized `promptOutcomes` and `sessionError`, compared in one
  `deepEqual` so a failure shows one diff) and `toolResultBlock` (the
  PermissionDenied tests' tool_result). `promptOutcomes` needs
  normalizing: PreModelSwitch's rejection names the hook command.

- **Hook frames can't keep the spec's narrow relaxation.** Concurrent
  hooks (the parallel calls' chains, PermissionRequest beside
  `canUseTool`, PostModelSwitch beside the next UserPromptSubmit) stream
  in either order, depending on which hook process runs first. Resolved
  by Anton (2026-11-04): one line per hook run, merged by `hook_id`, sorted per
  turn. The README holds the hook model behind it.
- **The project key leaks into the compaction summary** (its transcript
  path); normalized as `<project-key>`. Likewise the subagent's id
  (`a` + 16 hex) in the Agent call's result: `<agent-id>`.
  The hand-back's `duration_ms` varies too: `<ms>`.
- **StopFailure raced the session's teardown.** It fires after the
  failed turn's result. With the input ended there, the CLI shut down,
  sometimes before hook.ts ran, and exited with an error, so the
  iteration threw. The literals had been generated without StopFailure
  in `calledEvents`, so they pinned its absence. Resolved inside the
  existing types (the reviewer's recommendation): the trigger sends a
  second prompt ("after the failure", answered "ok") whose `before`
  awaits `waitForHook("StopFailure")`. StopFailure is now in every
  mode's `calledEvents`, and the session ends normally (`sessionError`
  undefined).
- **Permission mode.** Root AGENTS.md says a spawned instance takes
  `dontAsk` or `auto`. Most scenarios leave the mode unset and allow
  through `canUseTool`, since PermissionRequest and Notification only
  fire on a permission prompt. Resolved by Anton: root AGENTS.md now
  lists the exception for tests of the permission prompt itself.
- **State 2026-11-04:** Anton approved references and diffs, generated
  literals (cases.ts plus update-literals.ts), the renames, the
  README/AGENTS.md split, and the SPEC rewrite (done). All tasks are
  done and reviewed (reviewer 856ac8cf approved, archived). Anton's
  review: generated files moved to generated/, one suite run instead of
  three; ConfigChange's exit-2 blocking stays untested (Anton: not
  needed). Final critical review (reviewer 85f89123, approved,
  archived): doc fixes only. 11 events stream no hook frames under the
  SDK (README, FINDINGS corrected); mode exceptions and `{}`'s meanings
  in README; evidence boundaries (request lines novel across recipients;
  one `<uuid>` for every uuid); stale spec details. Decisions for Anton:
  an event-inventory test (done, task 13), generator preconditions
  (rejected), projection unit tests (deferred). Anton approved
  2026-11-04; phase A is complete.
- **hook.mjs became hook.ts**: lint covers tests/ and flagged its node
  globals as `no-undef`; as TypeScript it's linted and type-checked like
  the rest. The SPEC rewrite says hook.ts.
- **Spec grammar updated in the SPEC rewrite:** `<hook-command>`,
  `<project-key>`, empty fields quoted, `calledEvents`, frames by turn.
- **`calledEvents` (distinct, sorted) added to `HookRunTimelines`.**
  Without it, a test whose event shows no output in any mode (StopFailure
  in every mode) passes even if the hook stops firing.

## Implementation-Time Decisions

- **The reference tests compare with `REFERENCES` itself**
  (references.test.ts), so the reference timelines are written once, in
  references.ts.
- **The unfired cases observe `hookRunTimelines(run)`** (plus
  `deniedToolResult` for the two deny cases), not `{timelines,
  eventCalls}`: `calledEvents` already shows the event's absence, and
  `eventCalls` would repeat it.
- **`mapTriggers` and `TRIGGER_KEYS`** in scenarios.ts build the
  per-trigger records (`References.triggers`, `REFERENCE_CASES.triggers`)
  without a cast at each site.
- **A prefix regeneration refuses changed references.** The other files
  would still hold diffs against the old ones, so it throws before
  writing.
- **A trigger's reference is named `<trigger>-reference`**
  (`triggerScenario` with an empty `answeredEvents`).

- **Empty fields are JSON-quoted** (`""`) as well as fields with a
  newline, so a `hook_response` with empty stdout doesn't read as a
  missing field.
- **The hook log lives in the scratch config dir** (`<config>/hook-log.jsonl`),
  not under docs/; the probes copy it out with the rest of the run.
- **The worktree trigger stops after EnterWorktree.** The derisk's
  ExitWorktree `remove` step served WorktreeRemove, a non-goal; hook.ts
  has no WorktreeRemove fixture.
- **`/add-dir added`** with `<cwd>/added` created in setup, so the prompt
  text is the same every run.
- **The run settles its input before returning.** At session end, the
  prompt still waiting for its result is released and records no
  outcome, and no further `before` runs or prompt is sent;
  `promptOutcomes` is returned as a copy. A session closed by
  the 240 s timeout shows as `sessionError` ("session closed after …"),
  so a teardown hang fails the literal.
- **`waitForHookCall` reads only complete log lines.** Watch errors and
  parse errors reject through one idempotent cleanup.
- **The hook command is shell-quoted**, so a checkout path with spaces
  still runs.
- **Generated files live in tests/sdk/hook-events/generated/** (Anton's
  convention for committed generated files). A full regeneration removes
  stale generated tests only there.
- **One run after regenerating, not three.** The known concurrent hooks
  are sorted within their turn; a race nobody knew of shows as a test
  failing on an unchanged tree, which is when to investigate it.
