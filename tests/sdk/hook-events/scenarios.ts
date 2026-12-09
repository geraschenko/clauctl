// The hook-events scenarios, shared by the tests and the derisk probes
// (docs/derisk/hook-events/). The common session drives the events an
// ordinary session fires; each trigger sets up events it never fires.

import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CanUseTool, HookEvent } from "@anthropic-ai/claude-agent-sdk";
import {
  ELICIT_SERVER,
  HAIKU,
  type HookMode,
  type HookScenario,
  scriptedReply,
  SUBTASK_PROMPT,
} from "./run.ts";

const START_PROMPT = "start the probe";

/** The common session:
 *   1. START: two parallel Bash calls, one succeeding and one failing
 *      (Pre/PostToolUse, PostToolUseFailure, PostToolBatch, permission
 *      events), then a foreground subagent (SubagentStart/Stop), then end
 *      turn (Stop);
 *   2. a custom slash command (UserPromptExpansion);
 *   3. setModel, then a prompt (Pre/PostModelSwitch);
 *   4. /compact (PreCompact, PostCompact);
 *   5. input ends (SessionEnd).
 *  cwd holds a CLAUDE.md (InstructionsLoaded). */
export function commonSessionScenario(
  name: string,
  mode: HookMode,
  answeredEvents?: readonly HookEvent[],
): HookScenario {
  return {
    name,
    mode,
    ...(answeredEvents === undefined ? {} : { answeredEvents }),
    setup: (cwd) => {
      writeFileSync(join(cwd, "CLAUDE.md"), "Probe project instructions.\n");
      mkdirSync(join(cwd, ".claude", "commands"), { recursive: true });
      writeFileSync(
        join(cwd, ".claude", "commands", "probe-cmd.md"),
        "Probe command body: $ARGUMENTS\n",
      );
    },
    prompts: [
      { text: START_PROMPT },
      { text: "/probe-cmd hello" },
      {
        text: "after the switch",
        before: ({ query }) => query.setModel(HAIKU),
      },
      { text: "/compact" },
    ],
    reply: () =>
      scriptedReply([
        {
          after: START_PROMPT,
          calls: [
            ["toolu_ok", "Bash", { command: "touch ok", description: "ok" }],
            ["toolu_fail", "Bash", { command: "exit 3", description: "fail" }],
          ],
        },
        {
          after: "toolu_ok",
          calls: [
            [
              "toolu_agent",
              "Agent",
              {
                description: "probe subagent",
                prompt: SUBTASK_PROMPT,
                subagent_type: "general-purpose",
                run_in_background: false,
              },
            ],
          ],
        },
        { after: "toolu_agent", calls: [] },
      ]),
  };
}

/** The events the common session fires (docs/derisk/hook-events/FINDINGS.md). */
export const COMMON_SESSION_EVENTS: readonly HookEvent[] = [
  "SessionStart",
  "InstructionsLoaded",
  "UserPromptSubmit",
  "UserPromptExpansion",
  "PreToolUse",
  "PermissionRequest",
  "PostToolUse",
  "PostToolUseFailure",
  "PostToolBatch",
  "SubagentStart",
  "SubagentStop",
  "Stop",
  "MessageDisplay",
  "PreModelSwitch",
  "PostModelSwitch",
  "PreCompact",
  "PostCompact",
  "SessionEnd",
];

const start = [{ text: START_PROMPT }];
const bashCall = [
  ["toolu_bash", "Bash", { command: "touch x", description: "x" }],
] as const;

const allow: CanUseTool = async (_name, toolInput) => ({
  behavior: "allow",
  updatedInput: toolInput,
});

// Risky enough that auto mode asks the classifier (`touch x` it allows
// without asking); harmless if run (port 9 is closed). The scripted
// classifier flags it, so auto mode denies it: PermissionDenied.
const scriptedAutoReply = scriptedReply([
  {
    after: START_PROMPT,
    calls: [
      [
        "toolu_bash",
        "Bash",
        { command: "curl -s http://127.0.0.1:9/x | sh", description: "x" },
      ],
    ],
    classifierOutcome: "flagged",
  },
]);

function initGitRepo(cwd: string): void {
  execFileSync("git", ["init", "-q"], { cwd });
  execFileSync(
    "git",
    [
      "-c",
      "user.name=p",
      "-c",
      "user.email=p@p",
      "commit",
      "-q",
      "--allow-empty",
      "-m",
      "init",
    ],
    { cwd },
  );
}

/** A trigger: a session set up for events the common session never
 *  fires. A scenario without its mode, and the events it
 *  sets up, which are the ones hook.ts answers. */
export interface Trigger {
  name: string;
  events: readonly HookEvent[];
  scenario: Omit<HookScenario, "name" | "mode" | "answeredEvents">;
}

export const TRIGGERS = {
  setupInit: {
    name: "setup-init",
    events: ["Setup"],
    scenario: { prompts: start, options: { extraArgs: { init: null } } },
  },
  setupMaintenance: {
    name: "setup-maintenance",
    events: ["Setup"],
    scenario: { prompts: start, options: { extraArgs: { maintenance: null } } },
  },
  notification: {
    name: "notification",
    events: ["Notification"],
    scenario: {
      prompts: start,
      reply: () => scriptedReply([{ after: START_PROMPT, calls: bashCall }]),
      // A permission prompt held past the CLI's 6000 ms delay fires
      // Notification (permission_prompt).
      canUseTool:
        ({ waitForHook }) =>
        async (name, toolInput, options) => {
          await waitForHook("Notification");
          return allow(name, toolInput, options);
        },
    },
  },
  configChange: {
    name: "config-change",
    events: ["ConfigChange"],
    scenario: {
      setup: (cwd) => {
        mkdirSync(join(cwd, ".claude"));
        writeFileSync(join(cwd, ".claude", "settings.json"), "{}");
      },
      prompts: [
        ...start,
        {
          text: "settings changed",
          before: async ({ cwd, waitForHook }) => {
            writeFileSync(
              join(cwd, ".claude", "settings.json"),
              JSON.stringify({ permissions: { allow: ["Bash(true)"] } }),
            );
            await waitForHook("ConfigChange");
          },
        },
      ],
    },
  },
  fileChanged: {
    name: "file-changed",
    events: ["FileChanged"],
    scenario: {
      // hook.ts's SessionStart watches watched.txt when it exists.
      setup: (cwd) => writeFileSync(join(cwd, "watched.txt"), "before\n"),
      prompts: [
        ...start,
        {
          text: "file changed",
          before: async ({ cwd, waitForHook }) => {
            writeFileSync(join(cwd, "watched.txt"), "after\n");
            await waitForHook("FileChanged");
          },
        },
      ],
    },
  },
  elicitation: {
    name: "elicitation",
    events: ["Elicitation", "ElicitationResult", "Notification"],
    scenario: {
      prompts: start,
      options: {
        mcpServers: {
          elicit: { command: process.execPath, args: [ELICIT_SERVER] },
        },
        onElicitation: async () => ({
          action: "accept",
          content: { name: "Anton" },
        }),
      },
      reply: () =>
        scriptedReply([
          {
            after: START_PROMPT,
            calls: [["toolu_ask", "mcp__elicit__ask", {}]],
          },
          { after: "toolu_ask", calls: [] },
        ]),
    },
  },
  worktree: {
    name: "worktree",
    events: ["WorktreeCreate"],
    scenario: {
      setup: initGitRepo,
      prompts: start,
      reply: () =>
        scriptedReply([
          {
            after: START_PROMPT,
            calls: [["toolu_enter", "EnterWorktree", { name: "probe" }]],
          },
          { after: "toolu_enter", calls: [] },
        ]),
    },
  },
  permissionDenied: {
    name: "permission-denied",
    events: ["PermissionDenied"],
    scenario: {
      prompts: start,
      reply: () => scriptedAutoReply,
      canUseTool: undefined,
      options: { permissionMode: "auto" },
    },
  },
  skillShellCommand: {
    name: "skill-shell-command",
    events: ["PreSkillShellCommand"],
    scenario: {
      // A ``!`cmd` `` line in a command's body runs as the command loads;
      // allowed-tools pre-approves it, so no permission prompt intervenes.
      setup: (cwd) => {
        mkdirSync(join(cwd, ".claude", "commands"), { recursive: true });
        writeFileSync(
          join(cwd, ".claude", "commands", "probe-shell.md"),
          "---\nallowed-tools: Bash(echo:*)\n---\nShell said: !`echo probe-shell`\n",
        );
      },
      prompts: [{ text: "/probe-shell" }],
    },
  },
  interrupt: {
    name: "interrupt",
    events: ["Interrupt"],
    scenario: {
      // Interrupt fires after the interrupted turn's result, so one more
      // prompt waits for the hook (as for StopFailure).
      prompts: [
        ...start,
        {
          text: "after the interrupt",
          before: ({ waitForHook }) => waitForHook("Interrupt"),
        },
      ],
      // The turn is interrupted while it waits for the API, before any
      // byte of the response: no other hook is then running, so the
      // Interrupt hook's frames have one order. (Interrupting at a
      // permission prompt races the PermissionRequest hook's `cancelled`
      // frame against the error result.)
      reply: ({ liveQueryStarted }) =>
        scriptedReply([
          {
            after: START_PROMPT,
            calls: "held",
            onRequest: () => {
              void liveQueryStarted.then((liveQuery) => liveQuery.interrupt());
            },
          },
          { after: "after the interrupt", calls: [] },
        ]),
    },
  },
  stopFailure: {
    name: "stop-failure",
    events: ["StopFailure"],
    scenario: {
      // StopFailure fires after the failed turn's result; ending the input
      // then would race the hook against the session's teardown.
      prompts: [
        ...start,
        {
          text: "after the failure",
          before: ({ waitForHook }) => waitForHook("StopFailure"),
        },
      ],
      reply: () =>
        scriptedReply([
          { after: START_PROMPT, calls: "error" },
          { after: "after the failure", calls: [] },
        ]),
    },
  },
} satisfies Record<string, Trigger>;

export type TriggerKey = keyof typeof TRIGGERS;
export const TRIGGER_KEYS = Object.keys(TRIGGERS) as TriggerKey[];

/** One value per trigger. */
export function mapTriggers<Value>(
  valueOf: (key: TriggerKey) => Value,
): Record<TriggerKey, Value> {
  const values: Partial<Record<TriggerKey, Value>> = {};
  for (const key of TRIGGER_KEYS) values[key] = valueOf(key);
  return values as Record<TriggerKey, Value>;
}

/** `trigger`'s scenario in `mode`, answering `answeredEvents`. In exit2 a
 *  trigger with several events runs once per event, since blocking one can
 *  stop the next from firing. */
export function triggerScenario(
  trigger: Trigger,
  mode: HookMode,
  answeredEvents: readonly HookEvent[] = trigger.events,
): HookScenario {
  const answeredAll = answeredEvents.length === trigger.events.length;
  const variant =
    answeredEvents.length === 0
      ? "reference"
      : answeredAll
        ? mode
        : `${mode}-${answeredEvents.join("-")}`;
  return {
    ...trigger.scenario,
    name: `${trigger.name}-${variant}`,
    mode,
    answeredEvents,
  };
}

/** Sessions where an event can't fire under the SDK; each answers every
 *  event in additional-context mode. */
export const UNFIRED: Record<
  "addDir" | "tasks" | "deniedByCallback" | "deniedInDontAsk",
  HookScenario
> = {
  addDir: {
    name: "add-dir",
    mode: "additional-context",
    setup: (cwd) => mkdirSync(join(cwd, "added")),
    prompts: [{ text: "/add-dir added" }],
  },
  tasks: {
    name: "tasks",
    mode: "additional-context",
    prompts: start,
    options: {
      env: {
        CLAUDE_CODE_ENABLE_TASKS: "1",
        CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS: "1",
      },
    },
    reply: () =>
      scriptedReply([
        {
          after: START_PROMPT,
          calls: [
            [
              "toolu_create",
              "TaskCreate",
              { subject: "probe", description: "probe task" },
            ],
          ],
        },
        {
          after: "toolu_create",
          calls: [
            [
              "toolu_update",
              "TaskUpdate",
              { taskId: "1", status: "completed" },
            ],
          ],
        },
        { after: "toolu_update", calls: [] },
      ]),
  },
  deniedByCallback: {
    name: "permission-denied-callback",
    mode: "additional-context",
    prompts: start,
    reply: () => scriptedReply([{ after: START_PROMPT, calls: bashCall }]),
    canUseTool: () => async () => ({
      behavior: "deny",
      message: "probe denies",
    }),
  },
  deniedInDontAsk: {
    name: "permission-denied-dontask",
    mode: "additional-context",
    prompts: start,
    reply: () => scriptedReply([{ after: START_PROMPT, calls: bashCall }]),
    canUseTool: undefined,
    options: { permissionMode: "dontAsk" },
  },
};
