import assert from "node:assert/strict";
import { test } from "node:test";
import { unknownFrameAnomaly } from "./unknown-frame.ts";

test("an unknown frame's anomaly names its class, uuid and field names, and none of its contents", () => {
  const frame = {
    type: "system",
    subtype: "subtype_of_the_future",
    uuid: "f37efad9-35e1-4bd2-ada6-6097898b148c",
    session_id: "60d6a525-86a5-4375-975b-a20c33938050",
    text: "the user's secret",
  };
  assert.deepEqual(unknownFrameAnomaly(frame), {
    kind: "unknown-frame",
    detail:
      "system/subtype_of_the_future on query, uuid f37efad9-35e1-4bd2-ada6-6097898b148c, fields: type, subtype, uuid, session_id, text",
  });
});

test("an unknown frame without a type, or that is no object, still gets a class and a detail", () => {
  assert.equal(
    unknownFrameAnomaly({ state: "queued" }).detail,
    "? on query, uuid none, fields: state",
  );
  assert.equal(
    unknownFrameAnomaly("the user's secret").detail,
    "? on query, uuid none, fields: not an object (string)",
  );
});
