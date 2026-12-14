import assert from "node:assert/strict";
import { test } from "node:test";
import type { MessageParam } from "@anthropic-ai/sdk/resources";
import {
  userText,
  userTurnParts,
  userTurnPartsFromText,
} from "./user-turn-parts.ts";

const asUserContent = (content: string | unknown[]): MessageParam["content"] =>
  content as MessageParam["content"];

test("userText handles string and block content", () => {
  assert.equal(userText(asUserContent("hello")), "hello");
  assert.equal(
    userText(
      asUserContent([
        { type: "image", source: {} },
        { type: "text", text: "with image" },
      ]),
    ),
    "with image",
  );
});

test("userTurnParts: an image or document block shows as [type] at its place; a tool result gives nothing", () => {
  assert.deepEqual(
    userTurnParts(
      asUserContent([
        { type: "image", source: {} },
        { type: "text", text: "with image" },
        { type: "document", source: {} },
      ]),
    ),
    [{ kind: "prompt", text: "[image]\nwith image\n[document]" }],
  );
  assert.deepEqual(
    userTurnParts(asUserContent([{ type: "image", source: {} }])),
    [{ kind: "prompt", text: "[image]" }],
  );
  assert.deepEqual(
    userTurnParts(
      asUserContent([{ type: "tool_result", tool_use_id: "t", content: "x" }]),
    ),
    [],
  );
});

// userTurnParts fixtures are verbatim tag shapes from captured 2.1.211
// sessions (docs/specs/tui-rendering-parity.md, WORK LOG 2026-07-18
// critique round).

test("userTurnParts: plain prompt and tool-result carrier", () => {
  assert.deepEqual(userTurnParts(asUserContent("just a question")), [
    { kind: "prompt", text: "just a question" },
  ]);
  assert.deepEqual(
    userTurnParts(
      asUserContent([{ type: "tool_result", tool_use_id: "t", content: [] }]),
    ),
    [],
  );
});

test("userTurnParts: command tags in either order, args captured", () => {
  assert.deepEqual(
    userTurnPartsFromText(
      "<command-name>/compact</command-name>\n            <command-message>compact</command-message>\n            <command-args></command-args>",
    ),
    [{ kind: "slashCommand", command: "/compact", args: "" }],
  );
  assert.deepEqual(
    userTurnPartsFromText(
      "<command-message>spec</command-message>\n<command-name>/spec</command-name>\n<command-args>do the thing</command-args>",
    ),
    [{ kind: "slashCommand", command: "/spec", args: "do the thing" }],
  );
});

test("userTurnParts: local-command stdout and caveat", () => {
  assert.deepEqual(
    userTurnPartsFromText(
      "<local-command-stdout>Login successful</local-command-stdout>",
    ),
    [{ kind: "slashCommandOutput", text: "Login successful" }],
  );
  assert.deepEqual(
    userTurnPartsFromText(
      "<local-command-caveat>Caveat: local commands.</local-command-caveat>",
    ),
    [],
  );
});

test("userTurnParts: bash passthrough with <>-only entity unescaping", () => {
  assert.deepEqual(
    userTurnPartsFromText("<bash-input>git show HEAD</bash-input>"),
    [{ kind: "bashInput", command: "git show HEAD" }],
  );
  assert.deepEqual(
    userTurnPartsFromText(
      "<bash-stdout>Author: A &lt;a@b.c&gt; & more</bash-stdout><bash-stderr></bash-stderr>",
    ),
    // & stays: the CLI escapes exactly < and > (empirical).
    [{ kind: "bashOutput", stdout: "Author: A <a@b.c> & more", stderr: "" }],
  );
});

test("userTurnParts: ide_selection then the real prompt", () => {
  assert.deepEqual(
    userTurnPartsFromText(
      "<ide_selection>The user selected lines 1 to 2.</ide_selection>\nWhat does it do?",
    ),
    [
      {
        kind: "contextTag",
        tag: "ide_selection",
        text: "The user selected lines 1 to 2.",
      },
      { kind: "prompt", text: "What does it do?" },
    ],
  );
});

test("userTurnParts: a blank context tag gives no part", () => {
  assert.deepEqual(
    userTurnPartsFromText("<ide_selection> \n</ide_selection>fix it"),
    [{ kind: "prompt", text: "fix it" }],
  );
  assert.deepEqual(
    userTurnPartsFromText("<ide_selection>  </ide_selection>"),
    [],
  );
});

test("userTurnParts: malformed known tag falls back to one verbatim prompt", () => {
  const malformed = "<bash-input>unclosed";
  assert.deepEqual(userTurnPartsFromText(malformed), [
    { kind: "prompt", text: malformed },
  ]);
  const unknownTag = "see <not-a-real-tag> in the docs";
  assert.deepEqual(userTurnPartsFromText(unknownTag), [
    { kind: "prompt", text: unknownTag },
  ]);
});
