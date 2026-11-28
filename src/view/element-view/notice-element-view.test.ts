import assert from "node:assert/strict";
import { test } from "node:test";
import { PLAIN_DENY_MESSAGE } from "../../core/protocol/index.ts";
import type { NoticeElement } from "../element/index.ts";
import { PLAIN_STYLE, type Style } from "../style/index.ts";
import { noticeLines } from "./notice-element-view.ts";
import type { PresentationContext } from "./presentation-context.ts";

const CONTEXT: PresentationContext = {
  style: PLAIN_STYLE,
  width: 80,
  markdownTheme: undefined,
  hyperlinks: false,
};

/** The notice's one line at expanded. */
const line = (element: NoticeElement, context = CONTEXT): string => {
  const lines = noticeLines(element, "expanded", context);
  assert.equal(lines.length, 1);
  return lines[0]!;
};

const resolution = (
  resolution: Extract<
    NoticeElement,
    { notice: "permissionResolved" }
  >["resolution"],
): NoticeElement => ({
  kind: "notice",
  notice: "permissionResolved",
  toolUseId: "t1",
  toolName: "Bash",
  resolution,
});

test("each notice's text", () => {
  assert.equal(line({ kind: "notice", notice: "compacting" }), "compacting…");
  assert.equal(
    line({ kind: "notice", notice: "turnFailed", subtype: "error_max_turns" }),
    "turn failed: error_max_turns",
  );
  assert.equal(
    line({ kind: "notice", notice: "conversationReset" }),
    "conversation reset",
  );
  assert.equal(
    line({ kind: "notice", notice: "notification", text: "hello" }),
    "hello",
  );
  assert.equal(
    line({ kind: "notice", notice: "informational", content: "careful" }),
    "careful",
  );
  assert.equal(
    line({ kind: "notice", notice: "modelChanged", from: "a", to: "b" }),
    "[model: a -> b]",
  );
  assert.equal(
    line({
      kind: "notice",
      notice: "permissionModeChanged",
      from: "default",
      to: "acceptEdits",
    }),
    "[permission-mode: default -> acceptEdits]",
  );
});

test("a permission request names the tool and its identifying arguments", () => {
  const text = line({
    kind: "notice",
    notice: "permissionRequested",
    request: {
      toolUseId: "t1",
      arrivedAt: 0,
      toolName: "Bash",
      input: { command: "touch probe.txt" },
      suggestions: [],
    },
  });
  assert.ok(text.startsWith("permission requested: Bash "), text);
  assert.ok(text.includes("touch probe.txt"), text);
});

test("a permission resolution says what happened to the ask", () => {
  assert.equal(
    line(resolution({ behavior: "allow", updatedInput: {} })),
    "permission allowed",
  );
  assert.equal(
    line(
      resolution({
        behavior: "allow",
        updatedInput: {},
        updatedPermissions: [
          { type: "setMode", mode: "acceptEdits", destination: "session" },
        ],
      }),
    ),
    "permission allowed (+1 updates)",
  );
  assert.equal(
    line(resolution({ behavior: "deny", message: PLAIN_DENY_MESSAGE })),
    "permission denied",
  );
  assert.equal(
    line(resolution({ behavior: "deny", message: "use rg" })),
    "permission denied: use rg",
  );
  assert.equal(
    line(resolution({ behavior: "cancelled" })),
    "permission cancelled",
  );
});

test("a model refusal joins what it carries", () => {
  assert.equal(
    line({
      kind: "notice",
      notice: "modelRefusal",
      content: "refused",
      category: "cyber",
      explanation: undefined,
      fallbackModel: "other",
    }),
    "refused — category: cyber — falling back to other",
  );
});

test("a long notice wraps at expanded, shows its first lines at collapsed, is cut at one-line", () => {
  const notification: NoticeElement = {
    kind: "notice",
    notice: "notification",
    text: ["one two three four five six", "2", "3", "4", "5", "6"].join("\n"),
  };
  const context = { ...CONTEXT, width: 20 };
  assert.deepEqual(noticeLines(notification, "expanded", context), [
    "one two three four",
    "five six",
    "2",
    "3",
    "4",
    "5",
    "6",
  ]);
  assert.deepEqual(noticeLines(notification, "collapsed", context), [
    "one two three four",
    "five six",
    "2",
    "3",
    "4",
    "5",
  ]);
  const oneLine = noticeLines(notification, "one-line", context);
  assert.equal(oneLine.length, 1);
  assert.ok(oneLine[0]!.length <= 20 && oneLine[0]!.startsWith("one two"));
});

test("a notice is coloured by its severity, line by line", () => {
  const taggedStyle: Style = {
    ...PLAIN_STYLE,
    dim: (text) => `dim(${text})`,
    warning: (text) => `warning(${text})`,
    error: (text) => `error(${text})`,
  };
  const context = { ...CONTEXT, style: taggedStyle };
  assert.equal(
    line({ kind: "notice", notice: "conversationReset" }, context),
    "dim(conversation reset)",
  );
  assert.ok(
    line(
      {
        kind: "notice",
        notice: "modelRefusal",
        content: "refused",
        category: undefined,
        explanation: undefined,
        fallbackModel: undefined,
      },
      context,
    ).startsWith("error("),
  );
});
