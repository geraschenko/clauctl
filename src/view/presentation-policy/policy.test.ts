import assert from "node:assert/strict";
import { test } from "node:test";
import { UsageError } from "../../core/generated/util.ts";
import type { ElementKind } from "../element-view/index.ts";
import type { HookOutputKind } from "../../core/session/hook-output.ts";
import { NOTICE_NAMES } from "../element/index.ts";
import {
  atMostOneLineSource,
  DEFAULT_POLICY,
  DEFAULT_SOURCE,
  parseShow,
  type PolicySource,
  type PresentationPolicy,
  policyLevel,
  TUI_POLICY,
} from "./index.ts";

const read: ElementKind = { kind: "tool", name: "Read" };
const bash: ElementKind = { kind: "tool", name: "Bash" };
const prompt: ElementKind = { kind: "prompt" };

const policyOf = (...shows: string[]): PolicySource[] => [
  DEFAULT_SOURCE,
  ...shows.map(parseShow),
];

test("a later source wins whatever its specificity", () => {
  assert.equal(policyLevel(policyOf("*=collapsed"), read), "collapsed");
  assert.equal(
    policyLevel(policyOf("tool:Bash=hidden", "*=collapsed"), bash),
    "collapsed",
  );
});

test("only Bash: hide everything, then show Bash", () => {
  const policy = policyOf("*=hidden", "tool:Bash=collapsed");
  assert.equal(policyLevel(policy, bash), "collapsed");
  assert.equal(policyLevel(policy, read), "hidden");
  assert.equal(policyLevel(policy, prompt), "hidden");
});

test("within a source: exact, then family, then *", () => {
  const source: PolicySource = [
    ...parseShow("tool:Read=expanded"),
    ...parseShow("tool:*=one-line"),
    ...parseShow("*=hidden"),
  ];
  const policy = [DEFAULT_SOURCE, source];
  assert.equal(policyLevel(policy, read), "expanded");
  assert.equal(policyLevel(policy, bash), "one-line");
  assert.equal(policyLevel(policy, prompt), "hidden");
});

test("presets compose with later rules", () => {
  const policy = policyOf("conversation", "tool:Bash=one-line");
  assert.equal(policyLevel(policy, bash), "one-line");
  assert.equal(policyLevel(policy, read), "hidden");
  assert.equal(policyLevel(policy, { kind: "assistantText" }), "expanded");
  assert.equal(
    policyLevel(policyOf("conversation", "default"), read),
    "coalesced",
  );
});

test("atMostOneLineSource rounds collapsed and expanded only", () => {
  const policy = [atMostOneLineSource(DEFAULT_SOURCE)];
  assert.equal(policyLevel(policy, prompt), "one-line");
  assert.equal(policyLevel(policy, bash), "one-line");
  assert.equal(policyLevel(policy, read), "coalesced");
  assert.equal(
    policyLevel(policy, { kind: "attachment", type: "file" }),
    "hidden",
  );
});

test("parseShow: every kind string", () => {
  for (const [text, pattern] of [
    ["prompt", { match: "plain", elementKind: { kind: "prompt" } }],
    [
      "slash-command",
      { match: "plain", elementKind: { kind: "slashCommand" } },
    ],
    [
      "slash-command-output",
      { match: "plain", elementKind: { kind: "slashCommandOutput" } },
    ],
    ["bash-input", { match: "plain", elementKind: { kind: "bashInput" } }],
    ["bash-output", { match: "plain", elementKind: { kind: "bashOutput" } }],
    [
      "assistant-text",
      { match: "plain", elementKind: { kind: "assistantText" } },
    ],
    ["thinking", { match: "plain", elementKind: { kind: "thinking" } }],
    [
      "thinking-redacted",
      { match: "plain", elementKind: { kind: "thinkingRedacted" } },
    ],
    [
      "compact-summary",
      { match: "plain", elementKind: { kind: "compactSummary" } },
    ],
    [
      "compact-boundary",
      { match: "plain", elementKind: { kind: "compactBoundary" } },
    ],
    ["other", { match: "plain", elementKind: { kind: "other" } }],
    ["injected", { match: "plain", elementKind: { kind: "injected" } }],
    ["interrupt", { match: "plain", elementKind: { kind: "interrupt" } }],
    ["control", { match: "plain", elementKind: { kind: "control" } }],
    ["tool:mcp__x__y", { match: "tool", name: "mcp__x__y" }],
    ["tool:*", { match: "tool", name: undefined }],
    ["attachment:new_type", { match: "attachment", type: "new_type" }],
    ["attachment:*", { match: "attachment", type: undefined }],
    ["notice:modelChanged", { match: "notice", notice: "modelChanged" }],
    ["notice:*", { match: "notice", notice: undefined }],
  ] as const) {
    assert.deepEqual(parseShow(`${text}=one-line`), [
      { pattern, level: "one-line" },
    ]);
  }
});

test("parseShow: presets by name; unknown kinds, levels and presets are usage errors", () => {
  assert.equal(parseShow("all").length, 1);
  assert.equal(parseShow("default"), DEFAULT_SOURCE);
  for (const bad of [
    "text=expanded",
    "tool:=hidden",
    "Read=hidden",
    "prompt=big",
    "nosuch",
  ]) {
    assert.throws(() => parseShow(bad), UsageError, bad);
  }
});

test("parseShow: an unknown notice name is a usage error naming the notices", () => {
  for (const bad of ["notice:modelchanged=hidden", "notice:=hidden"]) {
    assert.throws(() => parseShow(bad), UsageError, bad);
  }
  assert.throws(
    () => parseShow("notice:nosuch=hidden"),
    /unknown notice "nosuch" .*modelChanged/u,
  );
});

test("parseShow: hook kinds; an unknown event or output is a usage error", () => {
  for (const [text, pattern] of [
    [
      "hook:PostToolUse:context",
      { match: "hook", event: "PostToolUse", output: "context" },
    ],
    ["hook:*:error", { match: "hook", event: undefined, output: "error" }],
    ["hook:Stop:*", { match: "hook", event: "Stop", output: undefined }],
    ["hook:*:*", { match: "hook", event: undefined, output: undefined }],
    [
      "allow-feedback",
      { match: "plain", elementKind: { kind: "allowFeedback" } },
    ],
  ] as const) {
    assert.deepEqual(parseShow(`${text}=hidden`)[0]!.pattern, pattern);
  }
  for (const bad of [
    "hook:PostTooluse:context",
    "hook:Stop:stderr",
    "hook:Stop",
    "hook:Stop:error:x",
  ]) {
    assert.throws(() => parseShow(`${bad}=hidden`), UsageError, bad);
  }
});

test("hook specificity: more fixed parameters win; equals, the last rule", () => {
  const postError = {
    kind: "hook",
    event: "PostToolUse",
    output: "error",
  } as const;
  const rules = (...texts: string[]): PresentationPolicy => [
    texts.flatMap((text) => parseShow(text)),
  ];
  assert.equal(
    policyLevel(
      rules(
        "*=collapsed",
        "hook:PostToolUse:error=expanded",
        "hook:*:error=hidden",
      ),
      postError,
    ),
    "expanded",
  );
  assert.equal(
    policyLevel(
      rules(
        "*=collapsed",
        "hook:*:error=hidden",
        "hook:PostToolUse:*=one-line",
      ),
      postError,
    ),
    "one-line",
  );
  assert.equal(
    policyLevel(
      rules(
        "*=collapsed",
        "hook:PostToolUse:*=one-line",
        "hook:*:error=hidden",
      ),
      postError,
    ),
    "hidden",
  );
  assert.equal(
    policyLevel(rules("*=collapsed", "attachment:*=hidden"), postError),
    "collapsed",
  );
});

test("default levels: messages and errors collapsed, contexts one-line, stdout hidden, allow feedback expanded; conversation hides them all", () => {
  const level = (policy: PresentationPolicy, output: HookOutputKind) =>
    policyLevel(policy, { kind: "hook", event: "PostToolUse", output });
  for (const output of ["message", "error", "blocked", "stopped"] as const) {
    assert.equal(level(DEFAULT_POLICY, output), "collapsed");
  }
  assert.equal(level(DEFAULT_POLICY, "context"), "one-line");
  assert.equal(level(DEFAULT_POLICY, "stdout"), "hidden");
  assert.equal(
    policyLevel(DEFAULT_POLICY, { kind: "allowFeedback" }),
    "expanded",
  );
  const conversation: PresentationPolicy = [parseShow("conversation")];
  assert.equal(level(conversation, "message"), "hidden");
  assert.equal(policyLevel(conversation, { kind: "allowFeedback" }), "hidden");
});

test("notices: expanded by default, hidden in conversation", () => {
  const conversation: PresentationPolicy = [parseShow("conversation")];
  for (const notice of NOTICE_NAMES) {
    assert.equal(
      policyLevel(DEFAULT_POLICY, { kind: "notice", notice }),
      "expanded",
    );
    assert.equal(
      policyLevel(conversation, { kind: "notice", notice }),
      "hidden",
    );
  }
  assert.equal(policyLevel(conversation, { kind: "thinking" }), "hidden");
});

test("the TUI's policy: tools one-line, Edit and read-only tools included; AskUserQuestion and Agent collapsed; the rest as the default", () => {
  const toolLevel = (name: string) =>
    policyLevel(TUI_POLICY, { kind: "tool", name });
  for (const name of ["Bash", "Edit", "Write", "Read", "mcp__server__tool"]) {
    assert.equal(toolLevel(name), "one-line", name);
  }
  assert.equal(policyLevel(DEFAULT_POLICY, read), "coalesced");
  assert.equal(toolLevel("AskUserQuestion"), "collapsed");
  assert.equal(toolLevel("Agent"), "collapsed");
  for (const elementKind of [prompt, { kind: "thinkingRedacted" }] as const) {
    assert.equal(
      policyLevel(TUI_POLICY, elementKind),
      policyLevel(DEFAULT_POLICY, elementKind),
    );
  }
});

test("notice rules: the named notice beats notice:*, which beats *", () => {
  const turnFailed: ElementKind = { kind: "notice", notice: "turnFailed" };
  const compacting: ElementKind = { kind: "notice", notice: "compacting" };
  // Most specific first: specificity decides, not the order.
  const policy: PresentationPolicy = [
    [
      ...parseShow("notice:turnFailed=one-line"),
      ...parseShow("notice:*=hidden"),
      ...parseShow("*=collapsed"),
    ],
  ];
  assert.equal(policyLevel(policy, turnFailed), "one-line");
  assert.equal(policyLevel(policy, compacting), "hidden");
  assert.equal(policyLevel(policy, read), "collapsed");
});
