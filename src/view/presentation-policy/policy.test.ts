import assert from "node:assert/strict";
import { test } from "node:test";
import { UsageError } from "../../core/generated/util.ts";
import type { ElementKind } from "../element-view/index.ts";
import {
  atMostOneLineSource,
  DEFAULT_SOURCE,
  parseShow,
  type PolicySource,
  policyLevel,
} from "./index.ts";

const read: ElementKind = { kind: "tool", name: "Read" };
const bash: ElementKind = { kind: "tool", name: "Bash" };
const prompt: ElementKind = { kind: "prompt" };

const policyOf = (...shows: string[]): PolicySource[] => [
  DEFAULT_SOURCE,
  ...shows.map(parseShow),
];

test("the default source holds the TUI's levels", () => {
  const policy = policyOf();
  assert.equal(policyLevel(policy, read), "coalesced");
  assert.equal(policyLevel(policy, bash), "collapsed");
  assert.equal(policyLevel(policy, { kind: "tool", name: "Edit" }), "expanded");
  assert.equal(policyLevel(policy, prompt), "expanded");
  assert.equal(policyLevel(policy, { kind: "thinking" }), "coalesced");
  assert.equal(
    policyLevel(policy, { kind: "attachment", type: "file" }),
    "hidden",
  );
});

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
  for (const [text, kind] of [
    ["prompt", { kind: "prompt" }],
    ["command", { kind: "command" }],
    ["assistant-text", { kind: "assistantText" }],
    ["thinking", { kind: "thinking" }],
    ["compact-summary", { kind: "compactSummary" }],
    ["compact-boundary", { kind: "compactBoundary" }],
    ["other", { kind: "other" }],
    ["injected", { kind: "injected" }],
    ["tool:mcp__x__y", { kind: "tool", name: "mcp__x__y" }],
    ["attachment:new_type", { kind: "attachment", type: "new_type" }],
  ] as const) {
    assert.deepEqual(parseShow(`${text}=one-line`), [
      { pattern: { match: "exact", kind }, level: "one-line" },
    ]);
  }
  assert.deepEqual(parseShow("tool:*=hidden")[0]!.pattern, {
    match: "family",
    family: "tool",
  });
  assert.deepEqual(parseShow("attachment:*=hidden")[0]!.pattern, {
    match: "family",
    family: "attachment",
  });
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
