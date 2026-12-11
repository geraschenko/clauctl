// Pins six `system` frames the CLI sends and sdk.d.ts does not declare
// (`UndeclaredSdkFrame`, src/core/protocol/sdk-frame.ts): what provokes
// each in a local SDK session, and its fields. Which undeclared frames
// cannot reach clauctl: docs/derisk/undeclared-system-frames/FINDINGS.md.
// FREE: answering shim.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import type { Options } from "@anthropic-ai/claude-agent-sdk";
import type { SdkFrame } from "../../src/core/protocol/index.ts";
import type { ShimReply } from "./answering-shim.ts";
import { assertVersions } from "./harness.ts";
import { runHookScenario, scriptedReply } from "./hook-events/run.ts";

assertVersions();

const PROMPT = "start the probe";
const FALLBACK_MODEL = "claude-sonnet-4-5-20250929";

type SystemFrame = Extract<SdkFrame, { type: "system" }>;

/** Git reads no configuration but the scratch repository's own: a
 *  machine's signing or hooks settings would change what the commit does. */
const ISOLATED_GIT_ENV = {
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
};

/** The `subtype` frames of one prompt's run, less the fields that differ
 *  between runs, and whether the session file holds an entry with a
 *  frame's uuid (a twin; `expectsSessionTwin` says none does). */
async function framesOf<Subtype extends SystemFrame["subtype"]>(
  subtype: Subtype,
  scenario: {
    options: Options;
    reply?: ShimReply;
    setup?: (cwd: string) => void;
  },
): Promise<{
  frames: object[];
  precedesInit: boolean;
  hasSessionTwin: boolean;
  cwd: string;
}> {
  const { reply } = scenario;
  const run = await runHookScenario({
    name: `undeclared-${subtype}`,
    mode: "additional-context",
    answeredEvents: [],
    prompts: [{ text: PROMPT }],
    canUseTool: undefined,
    options: scenario.options,
    ...(scenario.setup !== undefined && { setup: scenario.setup }),
    ...(reply !== undefined && { reply: () => reply }),
  });
  assert.equal(run.queryError, undefined);
  const isSubtype = (frame: SdkFrame): boolean =>
    frame.type === "system" && frame.subtype === subtype;
  const subtypeFrames = run.frames.filter(isSubtype);
  const entryIds = new Set<string>(
    run.entries.flatMap((entry) =>
      entry.uuid === undefined ? [] : [entry.uuid],
    ),
  );
  return {
    hasSessionTwin: subtypeFrames.some(
      (frame) => frame.uuid !== undefined && entryIds.has(frame.uuid),
    ),
    frames: subtypeFrames.map((frame) => {
      const fields: Record<string, unknown> = { ...frame };
      assert.match(String(fields["uuid"]), /^[0-9a-f-]{36}$/);
      assert.equal(fields["session_id"], run.sessionId);
      for (const key of ["type", "uuid", "session_id", "written_at"]) {
        delete fields[key];
      }
      return fields;
    }),
    precedesInit:
      run.frames.findIndex(isSubtype) <
      run.frames.findIndex(
        (frame) => frame.type === "system" && frame.subtype === "init",
      ),
    cwd: run.paths.cwd,
  };
}

/** The main agent runs `command` in Bash, then ends the turn. */
function bashReply(command: string): ShimReply {
  return scriptedReply([
    {
      after: PROMPT,
      calls: [["toolu_bash", "Bash", { command, description: "x" }]],
    },
    { after: "toolu_bash", calls: [] },
  ]);
}

test("model_fallback: the primary model fails and a fallback model is set", async () => {
  const { frames, hasSessionTwin } = await framesOf("model_fallback", {
    options: { permissionMode: "dontAsk", fallbackModel: FALLBACK_MODEL },
    reply: (body) => {
      const request = body as { stream?: boolean; model?: string };
      return request.stream === true && request.model !== FALLBACK_MODEL
        ? // The API's wording for a model it does not have; the CLI falls
          // back on a 404 only when the message names the model so.
          {
            status: 404,
            errorType: "not_found_error",
            message: `model: ${String(request.model)}`,
          }
        : undefined;
    },
  });
  assert.equal(frames.length, 1);
  // The session file holds the same occurrence under the same uuid
  // (`systemTwinExpectation`, src/core/agent-state/stream-classification.ts).
  assert.equal(hasSessionTwin, true);
  const [frame] = frames as [Record<string, unknown>];
  assert.deepEqual(
    { ...frame, original_model: "<primary>", content: "<wording>" },
    {
      subtype: "model_fallback",
      trigger: "model_not_found",
      original_model: "<primary>",
      fallback_model: FALLBACK_MODEL,
      content: "<wording>",
    },
  );
  assert.equal(typeof frame["original_model"], "string");
  assert.match(String(frame["content"]), /^Switched to Sonnet 4\.5 because /);
});

test("per_turn_effort_changed: the API refuses per-turn effort", async () => {
  let isRefused = false;
  const { frames, hasSessionTwin } = await framesOf("per_turn_effort_changed", {
    options: { permissionMode: "dontAsk" },
    reply: (body) => {
      if ((body as { stream?: boolean }).stream !== true || isRefused) {
        return undefined;
      }
      isRefused = true;
      return {
        status: 400,
        errorType: "invalid_request_error",
        message: "output_config: effort_unsupported",
      };
    },
  });
  assert.deepEqual(frames, [
    { subtype: "per_turn_effort_changed", per_turn_effort_active: false },
  ]);
  assert.equal(hasSessionTwin, false);
});

test("dev_intent: the assistant calls an iOS tool", async () => {
  const { frames, hasSessionTwin } = await framesOf("dev_intent", {
    options: { permissionMode: "dontAsk" },
    reply: bashReply("xcrun simctl list devices"),
  });
  assert.deepEqual(frames, [
    { subtype: "dev_intent", kind: "ios_app", trigger: "ios_command" },
  ]);
  assert.equal(hasSessionTwin, false);
});

test("vcs_state_changed: a Bash call commits", async () => {
  const { frames, cwd, hasSessionTwin } = await framesOf("vcs_state_changed", {
    options: { permissionMode: "auto", env: ISOLATED_GIT_ENV },
    setup: (repoDir) => {
      const git = (...args: string[]): void => {
        execFileSync("git", args, {
          cwd: repoDir,
          env: { ...process.env, ...ISOLATED_GIT_ENV },
        });
      };
      git("init", "-q", "-b", "main");
      git("config", "user.name", "probe");
      git("config", "user.email", "probe@example.com");
    },
    reply: bashReply("git commit --allow-empty -m probe"),
  });
  assert.deepEqual(frames, [
    { subtype: "vcs_state_changed", kind: "commit", branch: "main", cwd },
  ]);
  assert.equal(hasSessionTwin, false);
});

test("code_change_published: a Bash call's command and output name a pull request", async () => {
  const { frames, hasSessionTwin } = await framesOf("code_change_published", {
    options: { permissionMode: "auto" },
    // The CLI reads the command text and the output; no `gh` runs.
    reply: bashReply(
      "echo https://github.com/acme/widgets/pull/7; : gh pr create",
    ),
  });
  assert.deepEqual(frames, [
    {
      subtype: "code_change_published",
      provider: "github",
      url: "https://github.com/acme/widgets/pull/7",
      repo: "acme/widgets",
      identifier: "7",
      action: "created",
    },
  ]);
  assert.equal(hasSessionTwin, false);
});

test("session_title_changed: a session that starts with a title, before system/init", async () => {
  const { frames, precedesInit, hasSessionTwin } = await framesOf(
    "session_title_changed",
    {
      options: { permissionMode: "dontAsk", title: "probe title" },
    },
  );
  assert.deepEqual(frames, [
    { subtype: "session_title_changed", title: "probe title" },
  ]);
  assert.equal(hasSessionTwin, false);
  assert.equal(precedesInit, true);
});
