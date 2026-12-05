// SDK expectation: which notices a session entry records, so a rebuild
// recovers them (`entryNotices`, src/view/element/notice-builders.ts), and
// which only an SDK frame carries.
// (a) An API error ends its turn with a `result` of subtype `success` and
//     `is_error: true`; the error text is the synthetic assistant entry's.
// (b) A prompt a UserPromptSubmit hook blocks: a `system/informational`
//     frame and a `system/informational` entry with the same uuid, level
//     and content.
// (c) A hook's `systemMessage`: a `system/informational` frame and no
//     `system` entry.
// (b) and (c) are why `system/informational` is a `possible` twin on both
// streams (`systemTwinExpectation`, src/core/agent-state/stream-classification.ts).
// Model refusals cannot be provoked; real session files record them as
// `system/model_refusal_fallback` and `system/model_refusal_no_fallback`
// entries (fields `content`, `apiRefusalCategory`, `apiRefusalExplanation`,
// `fallbackModel`).
// LIVE: (a) and (b) reach no model; (c) is one haiku call.

import { newSessionId } from "../../src/core/ids.ts";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { Options } from "@anthropic-ai/claude-agent-sdk";
import type { SdkFrame } from "../../src/core/protocol/index.ts";
import {
  readSessionEntries,
  type SessionEntry,
  sessionFilePath,
} from "../../src/core/session/file.ts";
import { entryNotices, sdkFrameNotices } from "../../src/view/element/index.ts";
import { assertVersions, baseEnv, makeConfigDir, query } from "./harness.ts";

const HAIKU = "claude-haiku-4-5-20251001";

interface Run {
  readonly frames: readonly SdkFrame[];
  readonly entries: readonly SessionEntry[];
}

/** One "hi" prompt in a fresh session: every frame, then the file. */
async function run(configDir: string, options: Options): Promise<Run> {
  const cwd = mkdtempSync(join(tmpdir(), "clauctl-sdktest-"));
  const sessionId = newSessionId();
  const frames: SdkFrame[] = [];
  try {
    const hiQuery = query({
      prompt: "hi",
      options: {
        env: baseEnv(configDir),
        cwd,
        permissionMode: "dontAsk",
        sessionId,
        ...options,
      },
    });
    // SDK quirk: an error result followed by a non-zero CLI exit makes the
    // iterator throw after it has delivered every message.
    try {
      for await (const frame of hiQuery) frames.push(frame);
    } catch (error) {
      assert.equal(
        (error as { errorClass?: string }).errorClass,
        "error_result",
      );
    }
    hiQuery.close();
    return {
      frames,
      entries: readSessionEntries(sessionFilePath(configDir, cwd, sessionId)),
    };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

const informationalFrames = (
  frames: readonly SdkFrame[],
): Extract<SdkFrame, { subtype: "informational" }>[] =>
  frames.filter(
    (frame) => frame.type === "system" && frame.subtype === "informational",
  );

test("an API error: a `success` result with is_error, its text on the synthetic assistant entry", async () => {
  assertVersions();
  const { frames, entries } = await run(makeConfigDir("notice-sources"), {
    model: "no-such-model",
  });
  const result = frames.find((frame) => frame.type === "result");
  assert.ok(result, "no result frame");
  assert.equal(result.subtype, "success");
  assert.equal(result.is_error, true);
  assert.deepEqual(sdkFrameNotices(result), []);
  const apiErrors = entries.filter(
    (entry) => entry.type === "assistant" && entry.isApiErrorMessage === true,
  );
  assert.equal(apiErrors.length, 1, "expected one API-error synthetic");
  const { content } = apiErrors[0]!.message as {
    content: { type: string; text: string }[];
  };
  assert.deepEqual(content, [{ type: "text", text: result.result }]);
});

test("a prompt blocked by a hook: an informational frame and entry with one uuid and one notice", async () => {
  assertVersions();
  const { frames, entries } = await run(makeConfigDir("notice-sources"), {
    model: HAIKU,
    hooks: {
      UserPromptSubmit: [
        {
          hooks: [() => Promise.resolve({ decision: "block", reason: "NO" })],
        },
      ],
    },
  });
  const [frame, ...otherFrames] = informationalFrames(frames);
  assert.ok(frame, "no informational frame");
  assert.deepEqual(otherFrames, []);
  const entry = entries.find((candidate) => candidate.uuid === frame.uuid);
  assert.ok(entry, "no entry with the frame's uuid");
  assert.equal(entry.type, "system");
  assert.equal(entry.subtype, "informational");
  const notices = [
    {
      kind: "notice",
      notice: "informational",
      content:
        "UserPromptSubmit operation blocked by hook:\nNO\n\nOriginal prompt: hi",
    },
  ];
  assert.deepEqual(sdkFrameNotices(frame), notices);
  assert.deepEqual(entryNotices(entry), notices);
});

test("a hook's systemMessage: an informational frame and no system entry", async () => {
  assertVersions();
  const { frames, entries } = await run(makeConfigDir("notice-sources"), {
    model: HAIKU,
    hooks: {
      UserPromptSubmit: [
        { hooks: [() => Promise.resolve({ systemMessage: "SAYS" })] },
      ],
    },
  });
  assert.deepEqual(informationalFrames(frames).flatMap(sdkFrameNotices), [
    {
      kind: "notice",
      notice: "informational",
      content: "UserPromptSubmit says: SAYS",
    },
  ]);
  assert.deepEqual(
    entries.filter((entry) => entry.type === "system"),
    [],
  );
});
