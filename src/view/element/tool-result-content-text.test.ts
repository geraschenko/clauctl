import assert from "node:assert/strict";
import { test } from "node:test";
import { toolResultContentText } from "./tool-result-content-text.ts";

test("a string is the text as is", () => {
  assert.equal(toolResultContentText("a\nb"), "a\nb");
});

test("blocks join by newlines; a non-text block is its [type] placeholder", () => {
  assert.equal(
    toolResultContentText([
      { type: "text", text: "one" },
      {
        type: "image",
        source: { type: "base64", media_type: "image/png", data: "" },
      },
      { type: "text", text: "two" },
    ]),
    "one\n[image]\ntwo",
  );
  assert.equal(toolResultContentText([]), "");
});
