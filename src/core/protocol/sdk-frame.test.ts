import assert from "node:assert/strict";
import { test } from "node:test";
import {
  isUnpinnedSystemFrame,
  knownSdkFrame,
  unknownFrameClass,
} from "./sdk-frame.ts";

test("knownSdkFrame accepts a declared frame and the undeclared command_lifecycle", () => {
  // docs/derisk/uuid-stamping/captures/events.jsonl, first line.
  const lifecycle = {
    type: "command_lifecycle",
    command_uuid: "97d8936b-4948-446c-95d7-d7cc96ec24f5",
    state: "queued",
    uuid: "f37efad9-35e1-4bd2-ada6-6097898b148c",
    session_id: "60d6a525-86a5-4375-975b-a20c33938050",
  };
  assert.equal(knownSdkFrame(lifecycle), lifecycle);
  const status = { type: "system", subtype: "status", status: null };
  assert.equal(knownSdkFrame(status), status);
  const result = { type: "result", subtype: "a_result_subtype_of_the_future" };
  assert.equal(knownSdkFrame(result), result);
});

test("knownSdkFrame rejects an unknown type, an unknown system subtype, and what is no frame", () => {
  assert.equal(knownSdkFrame({ type: "frame_of_the_future" }), undefined);
  assert.equal(
    knownSdkFrame({ type: "system", subtype: "subtype_of_the_future" }),
    undefined,
  );
  assert.equal(knownSdkFrame({ type: "system" }), undefined);
  // An inherited property name is not a frame type.
  assert.equal(knownSdkFrame({ type: "toString" }), undefined);
  assert.equal(knownSdkFrame({ subtype: "status" }), undefined);
  assert.equal(knownSdkFrame("system"), undefined);
  assert.equal(knownSdkFrame(null), undefined);
});

test("unknownFrameClass is type/subtype, the type alone without a subtype, and ? without a type", () => {
  assert.equal(
    unknownFrameClass({ type: "system", subtype: "subtype_of_the_future" }),
    "system/subtype_of_the_future",
  );
  assert.equal(
    unknownFrameClass({ type: "frame_of_the_future" }),
    "frame_of_the_future",
  );
  assert.equal(unknownFrameClass({ state: "queued" }), "?");
  assert.equal(unknownFrameClass("system"), "?");
});

test("an unpinned system frame is known, and told apart from a pinned one", () => {
  const log = { type: "system", subtype: "ui_log" };
  const frame = knownSdkFrame(log);
  assert.equal(frame, log);
  assert.equal(frame !== undefined && isUnpinnedSystemFrame(frame), true);
  const status = knownSdkFrame({ type: "system", subtype: "status" });
  assert.equal(status !== undefined && isUnpinnedSystemFrame(status), false);
});
