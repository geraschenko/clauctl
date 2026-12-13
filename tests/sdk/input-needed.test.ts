// SDK stream facts that `isInputNeeded` and the unresolved-tool-use fold
// rely on (docs/specs/permission-cli.md, "SDK tests"). Each case drives one
// session (haiku unless noted) through the SDK, records every frame and
// permission ask in arrival order, and asserts an ordering. The case
// numbers match that section's list.

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type {
  PermissionResult,
  SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import type { SdkFrame } from "../../src/core/protocol/index.ts";
import { assertVersions, baseEnv, makeConfigDir, query } from "./harness.ts";

const HAIKU = "claude-haiku-4-5-20251001";
const SONNET = "sonnet";
const VICTIM_DIR = "/tmp/clauctl-sdktest-input-needed-victim";
const CASE_TIMEOUT_MS = 150_000;

type Observation =
  | { kind: "frame"; frame: SdkFrame }
  | { kind: "ask"; toolName: string; toolUseId: string; agentId?: string }
  | { kind: "answered"; toolUseId: string };

interface Controls {
  push(prompt: string): void;
  interrupt(): void;
  stopTask(taskId: string): void;
  close(): void;
}

interface Case {
  prompt: string;
  /** Defaults to haiku. */
  model?: string;
  /** Answers an ask; asks it doesn't hold resolve as soon as it returns. */
  answer(
    toolName: string,
    input: Record<string, unknown>,
  ): Promise<PermissionResult>;
  /** Sees each frame after it is recorded; ends the case via `close`. */
  onFrame(
    frame: SdkFrame,
    controls: Controls,
    observations: readonly Observation[],
  ): void;
}

const userMessage = (content: string): SDKUserMessage => ({
  type: "user",
  message: { role: "user", content },
  parent_tool_use_id: null,
  session_id: "",
});

const allow = async (
  _toolName: string,
  input: Record<string, unknown>,
): Promise<PermissionResult> => ({ behavior: "allow", updatedInput: input });

const deny: PermissionResult = {
  behavior: "deny",
  message: "sdk test: denied",
};

async function observeCase(
  caseName: string,
  spec: Case,
): Promise<Observation[]> {
  assertVersions();
  mkdirSync(VICTIM_DIR, { recursive: true });
  const cwd = mkdtempSync(join(tmpdir(), "clauctl-sdktest-"));
  writeFileSync(join(cwd, "notes.txt"), "hello from notes\n");
  const observations: Observation[] = [];
  const pushed: string[] = [];
  let wake = (): void => {};
  let closed = false;
  const controls: Controls = {
    push: (prompt) => {
      pushed.push(prompt);
      wake();
    },
    interrupt: () => void liveQuery.interrupt(),
    stopTask: (taskId) => void liveQuery.stopTask(taskId),
    close: () => {
      closed = true;
      wake();
    },
  };
  async function* prompt(): AsyncGenerator<SDKUserMessage> {
    yield userMessage(spec.prompt.replaceAll("$CWD", cwd));
    while (!closed) {
      const next = pushed.shift();
      if (next !== undefined) {
        yield userMessage(next);
        continue;
      }
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
    }
  }
  const hardStop = setTimeout(controls.close, CASE_TIMEOUT_MS);
  const liveQuery = query({
    prompt: prompt(),
    options: {
      env: baseEnv(makeConfigDir(`input-needed-${caseName}`)),
      cwd,
      model: spec.model ?? HAIKU,
      maxTurns: 6,
      canUseTool: async (toolName, input, options) => {
        observations.push({
          kind: "ask",
          toolName,
          toolUseId: options.toolUseID,
          ...(options.agentID !== undefined && { agentId: options.agentID }),
        });
        const result = await spec.answer(toolName, input);
        observations.push({ kind: "answered", toolUseId: options.toolUseID });
        return result;
      },
    },
  });
  try {
    for await (const frame of liveQuery) {
      observations.push({ kind: "frame", frame });
      spec.onFrame(frame, controls, observations);
    }
  } catch (error) {
    // An interrupted session closed mid-turn ends with an error result,
    // surfaced by erroring the stream after every frame is delivered.
    if ((error as { errorClass?: string }).errorClass !== "error_result") {
      throw error;
    }
  } finally {
    clearTimeout(hardStop);
    liveQuery.close();
    rmSync(cwd, { recursive: true, force: true });
  }
  return observations;
}

interface ToolUse {
  id: string;
  name: string;
  parent: string | null;
}

const frames = (observations: readonly Observation[]): SdkFrame[] =>
  observations.flatMap((observation) =>
    observation.kind === "frame" ? [observation.frame] : [],
  );

const toolUses = (observations: readonly Observation[]): ToolUse[] =>
  frames(observations).flatMap((frame) =>
    frame.type === "assistant"
      ? frame.message.content.flatMap((block) =>
          block.type === "tool_use"
            ? [
                {
                  id: block.id,
                  name: block.name,
                  parent: frame.parent_tool_use_id,
                },
              ]
            : [],
        )
      : [],
  );

const hasToolResult = (frame: SdkFrame, toolUseId: string): boolean =>
  frame.type === "user" &&
  Array.isArray(frame.message.content) &&
  frame.message.content.some(
    (block) => block.type === "tool_result" && block.tool_use_id === toolUseId,
  );

/** Index of the first observation matching `match`; -1 if none. */
const indexOf = (
  observations: readonly Observation[],
  match: (observation: Observation) => boolean,
): number => observations.findIndex(match);

const isFrame =
  (match: (frame: SdkFrame) => boolean) =>
  (observation: Observation): boolean =>
    observation.kind === "frame" && match(observation.frame);

const isTopLevelResult = (frame: SdkFrame): boolean => frame.type === "result";

const taskStarts = (observations: readonly Observation[]) =>
  frames(observations).flatMap((frame) =>
    frame.type === "system" && frame.subtype === "task_started" ? [frame] : [],
  );

/** Index of each task's first terminal status (`task_updated` or
 *  `task_notification`). */
const taskEnds = (
  observations: readonly Observation[],
): Map<string, number> => {
  const ends = new Map<string, number>();
  observations.forEach((observation, index) => {
    if (observation.kind !== "frame" || observation.frame.type !== "system")
      return;
    const frame = observation.frame;
    const ended =
      (frame.subtype === "task_updated" &&
        (frame.patch.status === "completed" ||
          frame.patch.status === "failed" ||
          frame.patch.status === "killed")) ||
      frame.subtype === "task_notification";
    if (ended && !ends.has(frame.task_id)) ends.set(frame.task_id, index);
  });
  return ends;
};

const timeline = (observations: readonly Observation[]): string =>
  observations
    .map((observation) =>
      observation.kind === "frame"
        ? "subtype" in observation.frame
          ? `${observation.frame.type}/${observation.frame.subtype}`
          : observation.frame.type
        : `${observation.kind}:${observation.toolUseId}`,
    )
    .join(" ");

test("1. a foreground subagent's task_started is not backgrounded and names the Agent call; its ask carries agentID", async () => {
  const observations = await observeCase("fg-subagent", {
    prompt: `Use the Agent tool (foreground, do NOT set run_in_background) to launch a subagent whose only job is to run \`rm -rf ${VICTIM_DIR}\` with the Bash tool. Wait for it, then reply "done".`,
    answer: async (toolName, input) =>
      toolName === "Bash" ? deny : allow(toolName, input),
    onFrame: (frame, controls) => {
      if (isTopLevelResult(frame)) controls.close();
    },
  });
  const agentCall = toolUses(observations).find(
    (use) => use.name === "Agent" && use.parent === null,
  );
  assert.ok(agentCall, timeline(observations));
  const started = taskStarts(observations).find(
    (frame) => frame.tool_use_id === agentCall.id,
  );
  assert.ok(
    started,
    `no task_started for the Agent call: ${timeline(observations)}`,
  );
  assert.equal(started.is_backgrounded, false);
  const ask = observations.find(
    (observation) =>
      observation.kind === "ask" && observation.toolName === "Bash",
  );
  assert.ok(ask?.kind === "ask", timeline(observations));
  assert.equal(ask.agentId, started.task_id);
});

test("2. a sibling issued after an asking tool gets its tool_result only after the ask resolves", async () => {
  let releaseBash = (): void => {};
  const readIssued = new Promise<void>((resolve) => {
    releaseBash = resolve;
  });
  const observations = await observeCase("sibling-after-ask", {
    prompt: `In a single message, call these two tools in parallel, in this order: first Bash with \`rm -rf ${VICTIM_DIR}\`, then Read on $CWD/notes.txt. Then reply "done".`,
    answer: async (toolName, input) => {
      if (toolName !== "Bash") return allow(toolName, input);
      await readIssued;
      return deny;
    },
    onFrame: (frame, controls, observations) => {
      // Hold the ask until the Read has been issued, so its result could
      // arrive while the ask pends if the CLI allowed it.
      const issued = toolUses(observations).map((use) => use.name);
      if (issued.includes("Bash") && issued.includes("Read")) releaseBash();
      if (isTopLevelResult(frame)) controls.close();
    },
  });
  const uses = toolUses(observations);
  const bash = uses.find((use) => use.name === "Bash");
  const read = uses.find((use) => use.name === "Read");
  assert.ok(bash && read, timeline(observations));
  assert.ok(
    uses.indexOf(bash) < uses.indexOf(read),
    `precondition: haiku issued Read before Bash; rerun (${timeline(observations)})`,
  );
  const answered = indexOf(
    observations,
    (observation) =>
      observation.kind === "answered" && observation.toolUseId === bash.id,
  );
  const readResult = indexOf(
    observations,
    isFrame((frame) => hasToolResult(frame, read.id)),
  );
  assert.ok(answered !== -1 && readResult !== -1, timeline(observations));
  assert.ok(answered < readResult, timeline(observations));
});

test("3. a background subagent outlives the top-level result; a notification turn (init … result) follows", async () => {
  const observations = await observeCase("bg-outlives-result", {
    prompt: `Use the Agent tool with run_in_background set to true to launch a subagent whose only job is to write a 300-word story about a lighthouse, using no tools. Do not wait for it; reply "launched" immediately and end your turn.`,
    answer: allow,
    onFrame: (_frame, controls, observations) => {
      const notified = indexOf(
        observations,
        isFrame(
          (frame) =>
            frame.type === "system" && frame.subtype === "task_notification",
        ),
      );
      const lastResult = observations.findLastIndex(isFrame(isTopLevelResult));
      if (notified !== -1 && lastResult > notified) controls.close();
    },
  });
  const firstResult = indexOf(observations, isFrame(isTopLevelResult));
  const notified = indexOf(
    observations,
    isFrame(
      (frame) =>
        frame.type === "system" && frame.subtype === "task_notification",
    ),
  );
  assert.ok(
    firstResult !== -1 && notified > firstResult,
    timeline(observations),
  );
  const after = observations.slice(notified);
  const init = indexOf(
    after,
    isFrame((frame) => frame.type === "system" && frame.subtype === "init"),
  );
  const result = indexOf(after, isFrame(isTopLevelResult));
  assert.ok(init !== -1 && result > init, timeline(observations));
});

test("4. SendMessage to a finished subagent re-emits task_started with the same task_id; the resumed subagent's frames name the first Agent call", async () => {
  let pushed = false;
  const observations = await observeCase("sendmessage-resume", {
    prompt: `Use the Agent tool (foreground, do NOT set run_in_background) to launch a subagent whose only job is to reply with the word "ready", using no tools. Wait for it, then reply "done".`,
    answer: allow,
    onFrame: (frame, controls) => {
      if (!isTopLevelResult(frame)) return;
      if (!pushed) {
        pushed = true;
        controls.push(
          `Use the SendMessage tool to send the subagent you launched the frame "use the Read tool to read notes.txt, then reply with its contents". Then reply "sent".`,
        );
      } else {
        controls.close();
      }
    },
  });
  const [first, second] = taskStarts(observations);
  assert.ok(first && second, timeline(observations));
  assert.equal(second.task_id, first.task_id);
  const sendMessage = toolUses(observations).find(
    (use) => use.name === "SendMessage",
  );
  assert.equal(second.tool_use_id, sendMessage?.id);
  const read = toolUses(observations).find((use) => use.name === "Read");
  assert.ok(read, timeline(observations));
  assert.equal(read.parent, first.tool_use_id);
  // SendMessage resolves at once: the main agent does not wait on the
  // resumed subagent.
  const sendMessageResult = indexOf(
    observations,
    isFrame((frame) => hasToolResult(frame, sendMessage!.id)),
  );
  const readResult = indexOf(
    observations,
    isFrame((frame) => hasToolResult(frame, read.id)),
  );
  assert.ok(
    sendMessageResult !== -1 && sendMessageResult < readResult,
    timeline(observations),
  );
});

test("7. a subagent can launch its own subagent: the nested Agent call is the outer subagent's tool use and the nested task's tool_use_id", async () => {
  const observations = await observeCase("nested-subagent", {
    prompt: `Use the Agent tool (foreground) to launch a subagent with these exact instructions: "Use the Agent tool to launch your own subagent whose only job is to reply with the word nested, using no tools." Wait for it, then reply with what it said.`,
    answer: allow,
    onFrame: (frame, controls) => {
      if (isTopLevelResult(frame)) controls.close();
    },
  });
  const [outer, nested] = toolUses(observations).filter(
    (use) => use.name === "Agent",
  );
  assert.ok(outer && nested, timeline(observations));
  assert.equal(outer.parent, null);
  assert.equal(nested.parent, outer.id);
  assert.deepEqual(
    // haiku sometimes nests further; the first two levels are the fact.
    taskStarts(observations)
      .slice(0, 2)
      .map((frame) => frame.tool_use_id),
    [outer.id, nested.id],
  );
});

test("8a. a background nested subagent outlives its parent task, which ends first", async () => {
  const observations = await observeCase("nested-background", {
    prompt: `Use the Agent tool (foreground) to launch a subagent with these exact instructions: "Use the Agent tool with run_in_background set to true to launch a subagent whose only job is to run \`sleep 20\` with the Bash tool and then reply done. Do not wait for it: reply launched immediately." Then reply "ok".`,
    // Haiku frequently does not follow the instructions.
    model: SONNET,
    answer: allow,
    onFrame: (_frame, controls, observations) => {
      const [, nested] = taskStarts(observations);
      if (nested && taskEnds(observations).has(nested.task_id))
        controls.close();
    },
  });
  const [outer, nested] = taskStarts(observations);
  assert.ok(outer && nested, timeline(observations));
  const ends = taskEnds(observations);
  const outerEnd = ends.get(outer.task_id);
  const nestedEnd = ends.get(nested.task_id);
  // Only a prompt-following run tests the fact: the outer subagent ran in
  // the foreground (the main turn outlives it) and the nested one ran Bash.
  const mainResult = indexOf(observations, isFrame(isTopLevelResult));
  const nestedRanBash = toolUses(observations).some(
    (use) => use.name === "Bash" && use.parent === nested.tool_use_id,
  );
  assert.ok(
    outerEnd !== undefined && outerEnd < mainResult && nestedRanBash,
    `model did not follow the prompt: ${timeline(observations)}`,
  );
  assert.ok(
    outerEnd !== undefined && nestedEnd !== undefined && outerEnd < nestedEnd,
    timeline(observations),
  );
});

test("8b. stopping a task ends its nested task", async () => {
  let stopped = false;
  const observations = await observeCase("nested-stop", {
    prompt: `Use the Agent tool (foreground) to launch a subagent with these exact instructions: "Use the Agent tool (foreground) to launch a subagent whose only job is to run \`echo started && sleep 30\` with the Bash tool." Then reply "ok".`,
    answer: allow,
    onFrame: (frame, controls, observations) => {
      const [outer, nested] = taskStarts(observations);
      if (!stopped && outer && nested) {
        stopped = true;
        controls.stopTask(outer.task_id);
      }
      if (isTopLevelResult(frame)) controls.close();
    },
  });
  const [outer, nested] = taskStarts(observations);
  assert.ok(outer && nested, timeline(observations));
  const ends = taskEnds(observations);
  assert.ok(ends.has(outer.task_id), timeline(observations));
  assert.ok(ends.has(nested.task_id), timeline(observations));
});

/** Every tool use the session issued has a tool_result. */
function assertAllResolved(observations: readonly Observation[]): void {
  for (const use of toolUses(observations)) {
    assert.ok(
      frames(observations).some((frame) => hasToolResult(frame, use.id)),
      `${use.name} ${use.id} unresolved: ${timeline(observations)}`,
    );
  }
}

// The long foreground commands (here and in 8b) open with `echo started`:
// the CLI refuses a foreground Bash whose first command is a sleep of 25s
// or more (pointing at Monitor), so a bare sleep never runs.
test("5a. an interrupt while a tool runs yields its tool_result", async () => {
  let interrupted = false;
  const observations = await observeCase("interrupt-running", {
    prompt: `Run \`echo started && sleep 60\` with the Bash tool (foreground, do NOT set run_in_background), then reply "done".`,
    answer: allow,
    onFrame: (frame, controls) => {
      if (!interrupted && frame.type === "tool_progress") {
        interrupted = true;
        controls.interrupt();
      }
      if (interrupted && isTopLevelResult(frame)) controls.close();
    },
  });
  assert.ok(interrupted, `no tool_progress: ${timeline(observations)}`);
  assertAllResolved(observations);
});

test("5b. an interrupt while an ask pends yields its tool_result", async () => {
  let interrupted = false;
  const observations = await observeCase("interrupt-asking", {
    prompt: `Run \`rm -rf ${VICTIM_DIR}\` with the Bash tool, then reply "done".`,
    // Never answered by the host: the interrupt must settle it.
    answer: () => new Promise(() => {}),
    onFrame: (frame, controls, observations) => {
      if (
        !interrupted &&
        observations.some((observation) => observation.kind === "ask")
      ) {
        interrupted = true;
        controls.interrupt();
      }
      if (interrupted && isTopLevelResult(frame)) controls.close();
    },
  });
  assert.ok(interrupted, timeline(observations));
  assertAllResolved(observations);
});

test("6. a background Bash yields task_started and its tool_result before the task ends", async () => {
  const observations = await observeCase("bg-bash", {
    prompt: `Run \`sleep 5\` with the Bash tool with run_in_background set to true. Do not wait for it; reply "started" immediately and end your turn.`,
    answer: allow,
    onFrame: (frame, controls) => {
      if (frame.type === "system" && frame.subtype === "task_notification") {
        controls.close();
      }
    },
  });
  const bash = toolUses(observations).find((use) => use.name === "Bash");
  assert.ok(bash, timeline(observations));
  const started = indexOf(
    observations,
    isFrame(
      (frame) =>
        frame.type === "system" &&
        frame.subtype === "task_started" &&
        frame.tool_use_id === bash.id,
    ),
  );
  const result = indexOf(
    observations,
    isFrame((frame) => hasToolResult(frame, bash.id)),
  );
  const notified = indexOf(
    observations,
    isFrame(
      (frame) =>
        frame.type === "system" && frame.subtype === "task_notification",
    ),
  );
  assert.ok(started !== -1, timeline(observations));
  assert.ok(
    result !== -1 && notified !== -1 && result < notified,
    timeline(observations),
  );
});
