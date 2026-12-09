// The hook-events suite's coverage table: every test as a scenario and
// what it pins of the run. update-literals.ts runs these cases and writes
// generated/: the test files and references.ts; see README.md.

import type { HookEvent } from "@anthropic-ai/claude-agent-sdk";
import type { HookMode, HookRun, HookScenario } from "./run.ts";
import {
  COMMON_SESSION_EVENTS,
  commonSessionScenario,
  mapTriggers,
  TRIGGER_KEYS,
  TRIGGERS,
  type TriggerKey,
  triggerScenario,
  UNFIRED,
} from "./scenarios.ts";
import {
  type HookRunTimelines,
  hookRunTimelines,
  timelinesDiff,
  toolResultBlock,
} from "./timeline.ts";

/** Where the suite exercises an SDK hook event. */
export type EventCoverage =
  | { kind: "commonSession" }
  | { kind: "trigger"; trigger: TriggerKey }
  | { kind: "unfired"; unfired: keyof typeof UNFIRED }
  | { kind: "untested"; reason: string };

const COMMON_SESSION = { kind: "commonSession" } as const;
const trigger = (key: TriggerKey): EventCoverage => ({
  kind: "trigger",
  trigger: key,
});

/** Keyed by the SDK's HookEvent, so tsc fails when an SDK bump adds an
 *  event the suite doesn't place. cases.test.ts checks it against the
 *  scenarios. */
export const EVENT_COVERAGE: Record<HookEvent, EventCoverage> = {
  PreToolUse: COMMON_SESSION,
  PostToolUse: COMMON_SESSION,
  PostToolUseFailure: COMMON_SESSION,
  PostToolBatch: COMMON_SESSION,
  Notification: trigger("notification"),
  UserPromptSubmit: COMMON_SESSION,
  UserPromptExpansion: COMMON_SESSION,
  SessionStart: COMMON_SESSION,
  SessionEnd: COMMON_SESSION,
  Stop: COMMON_SESSION,
  StopFailure: trigger("stopFailure"),
  Interrupt: trigger("interrupt"),
  SubagentStart: COMMON_SESSION,
  SubagentStop: COMMON_SESSION,
  PreCompact: COMMON_SESSION,
  PostCompact: COMMON_SESSION,
  PreModelSwitch: COMMON_SESSION,
  PostModelSwitch: COMMON_SESSION,
  PermissionRequest: COMMON_SESSION,
  PermissionDenied: trigger("permissionDenied"),
  Setup: trigger("setupInit"),
  TeammateIdle: { kind: "unfired", unfired: "tasks" },
  TaskCreated: { kind: "unfired", unfired: "tasks" },
  TaskCompleted: { kind: "unfired", unfired: "tasks" },
  Elicitation: trigger("elicitation"),
  ElicitationResult: trigger("elicitation"),
  ConfigChange: trigger("configChange"),
  WorktreeCreate: trigger("worktree"),
  WorktreeRemove: {
    kind: "untested",
    reason: "ExitWorktree remove refuses the hook's worktree (FINDINGS.md)",
  },
  InstructionsLoaded: COMMON_SESSION,
  CwdChanged: {
    kind: "untested",
    reason: "EnterWorktree switches cwd without firing it (FINDINGS.md)",
  },
  FileChanged: trigger("fileChanged"),
  DirectoryAdded: { kind: "unfired", unfired: "addDir" },
  MessageDisplay: COMMON_SESSION,
  PreSkillShellCommand: trigger("skillShellCommand"),
};

/** The references the diff cases compare with: each scenario run with
 *  `answeredEvents: []`. */
export interface References {
  commonSession: HookRunTimelines;
  triggers: Record<TriggerKey, HookRunTimelines>;
}

/** One test: its scenario and what it pins of the run. */
export interface SuiteCase {
  /** The test file, relative to tests/sdk/hook-events/generated/. */
  file: string;
  title: string;
  /** Where the scenario is defined, which hooks answer and how, and what
   *  the test pins; the generator writes it above the test. */
  description: string;
  scenario: HookScenario;
  /** The value the test compares with its literal. */
  observe(run: HookRun, references: References): unknown;
}

const OUTPUT_MODES: readonly HookMode[] = [
  "additional-context",
  "stdout",
  "system-message",
  "exit1",
];
const TRIGGER_MODES: readonly HookMode[] = [...OUTPUT_MODES, "exit2"];

const observeTimelines = (run: HookRun): HookRunTimelines =>
  hookRunTimelines(run);

/** The deny's tool_result, which carries no hook tag. */
const deniedToolResult = (run: HookRun): unknown =>
  toolResultBlock(run.requests, "toolu_bash", run.paths);

export const REFERENCE_CASES: {
  commonSession: SuiteCase;
  triggers: Record<TriggerKey, SuiteCase>;
} = {
  commonSession: {
    file: "references.test.ts",
    title: "common session",
    description:
      "commonSessionScenario (scenarios.ts), no hook answering; pins its timelines as REFERENCES.commonSession.",
    scenario: commonSessionScenario(
      "common-session-reference",
      "additional-context",
      [],
    ),
    observe: observeTimelines,
  },
  triggers: mapTriggers((key) => ({
    file: "references.test.ts",
    title: `trigger ${TRIGGERS[key].name}`,
    description: `TRIGGERS.${key} (scenarios.ts), no hook answering; pins its timelines as REFERENCES.triggers.${key}.`,
    scenario: triggerScenario(TRIGGERS[key], "additional-context", []),
    observe: observeTimelines,
  })),
};

function commonSessionCases(): SuiteCase[] {
  const diff = (run: HookRun, references: References): unknown =>
    timelinesDiff(references.commonSession, hookRunTimelines(run));
  return [
    ...OUTPUT_MODES.map((mode) => ({
      file: "output-kinds.test.ts",
      title: mode,
      description: `commonSessionScenario (scenarios.ts), every hook answering in hook.ts's ${mode} mode; pins the diff from REFERENCES.commonSession.`,
      scenario: commonSessionScenario(`common-session-${mode}`, mode),
      observe: diff,
    })),
    ...COMMON_SESSION_EVENTS.map((event) => ({
      file: `exit2/${event}.test.ts`,
      title: "exit 2",
      description: `commonSessionScenario (scenarios.ts), ${event} answering in hook.ts's exit2 mode; pins the diff from REFERENCES.commonSession.`,
      scenario: commonSessionScenario(`exit2-${event}`, "exit2", [event]),
      observe: diff,
    })),
  ];
}

function triggerCases(key: TriggerKey): SuiteCase[] {
  const trigger = TRIGGERS[key];
  const pinsDeniedToolResult = key === "permissionDenied";
  const diff = (run: HookRun, references: References): unknown => {
    const timelines = timelinesDiff(
      references.triggers[key],
      hookRunTimelines(run),
    );
    return pinsDeniedToolResult
      ? { timelines, deniedToolResult: deniedToolResult(run) }
      : timelines;
  };
  const pins = `the diff from REFERENCES.triggers.${key}${pinsDeniedToolResult ? " and the denied tool_result" : ""}`;
  return TRIGGER_MODES.flatMap((mode) => {
    // Blocking one event can stop the next from firing, so exit 2 runs
    // once per event.
    const answeredSets =
      mode === "exit2" && trigger.events.length > 1
        ? trigger.events.map((event) => [event])
        : [trigger.events];
    return answeredSets.map((answeredEvents) => ({
      file: `triggers/${trigger.name}.test.ts`,
      title:
        answeredEvents === trigger.events
          ? mode
          : `${mode} answering ${answeredEvents.join(", ")}`,
      description: `TRIGGERS.${key} (scenarios.ts), ${answeredEvents.join(", ")} answering in hook.ts's ${mode} mode; pins ${pins}.`,
      scenario: triggerScenario(trigger, mode, answeredEvents),
      observe: diff,
    }));
  });
}

const UNFIRED_TITLES: Record<keyof typeof UNFIRED, string> = {
  addDir: "DirectoryAdded doesn't fire: /add-dir is unavailable",
  tasks: "TaskCreated doesn't fire: TaskCreate stays disabled",
  deniedByCallback: "PermissionDenied doesn't fire on a canUseTool deny",
  deniedInDontAsk: "PermissionDenied doesn't fire in dontAsk mode",
};

function unfiredCases(): SuiteCase[] {
  return (Object.keys(UNFIRED) as (keyof typeof UNFIRED)[]).map((key) => {
    const pinsDeniedToolResult =
      key === "deniedByCallback" || key === "deniedInDontAsk";
    return {
      file: "unfired.test.ts",
      title: UNFIRED_TITLES[key],
      description: `UNFIRED.${key} (scenarios.ts); pins its timelines${pinsDeniedToolResult ? " and the denied tool_result" : ""}.`,
      scenario: UNFIRED[key],
      observe: pinsDeniedToolResult
        ? (run: HookRun): unknown => ({
            timelines: hookRunTimelines(run),
            deniedToolResult: deniedToolResult(run),
          })
        : observeTimelines,
    };
  });
}

/** `<file without .test.ts>/<title>`. */
export function caseKey(suiteCase: SuiteCase): string {
  return `${suiteCase.file.replace(/\.test\.ts$/, "")}/${suiteCase.title}`;
}

const ALL_CASES: readonly SuiteCase[] = [
  REFERENCE_CASES.commonSession,
  ...TRIGGER_KEYS.map((key) => REFERENCE_CASES.triggers[key]),
  ...commonSessionCases(),
  ...TRIGGER_KEYS.flatMap(triggerCases),
  ...unfiredCases(),
];

/** Every test, keyed by `caseKey`. */
export const CASES: Readonly<Record<string, SuiteCase>> = Object.fromEntries(
  ALL_CASES.map((suiteCase) => [caseKey(suiteCase), suiteCase]),
);
if (Object.keys(CASES).length !== ALL_CASES.length) {
  throw new Error("Two hook-events cases share a file and title.");
}
