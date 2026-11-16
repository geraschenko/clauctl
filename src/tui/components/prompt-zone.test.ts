import assert from "node:assert/strict";
import { test } from "node:test";
import {
  OSC133_OUTPUT_START,
  OSC133_PROMPT_END,
  OSC133_PROMPT_START,
  withPromptZone,
} from "./prompt-zone.ts";

const ZONE_START = OSC133_PROMPT_START;
const ZONE_END = OSC133_PROMPT_END + OSC133_OUTPUT_START;

test("a zone opens on its first line and closes on its last", () => {
  assert.deepEqual(withPromptZone(["a", "b"]), [
    ZONE_START + "a",
    ZONE_END + "b",
  ]);
});

test("a one-line zone opens before it closes", () => {
  assert.deepEqual(withPromptZone(["a"]), [ZONE_START + ZONE_END + "a"]);
});

test("no lines stay no lines", () => {
  assert.deepEqual(withPromptZone([]), []);
});
