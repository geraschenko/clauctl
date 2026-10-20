import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  CoalescedClause,
  ElementKind,
} from "../../view/element-view/index.ts";
import { stripAnsi } from "../../core/generated/text.ts";
import { coalescedLineComponent } from "./coalesced-line.ts";

const WIDTH = 80;

/** A clause whose phrase shows its label and the merged amount ("?" when
 *  undefined), so the line exposes how clauses merged. */
function clause(
  kind: ElementKind,
  amount: number | undefined,
  label: string,
  pending = false,
): CoalescedClause {
  return {
    kind,
    pending,
    amount,
    phrase: (merged) => `${label}:${merged ?? "?"}`,
  };
}

const read = (label = "read"): CoalescedClause =>
  clause({ kind: "tool", name: "Read" }, 1, label);
const grep = clause({ kind: "tool", name: "Grep" }, 1, "grep");
const thought = (seconds: number | undefined, label = "thought") =>
  clause({ kind: "thinking" }, seconds, label);

function lineText(
  clauses: readonly CoalescedClause[],
  hint: () => string | undefined = () => undefined,
): string | undefined {
  return coalescedLineComponent(clauses, hint)
    ?.render(WIDTH)
    .map(stripAnsi)
    .join("\n")
    .trim();
}

test("equal kinds merge, summing amounts, in order of first appearance; the first clause's phrase wins", () => {
  assert.equal(
    lineText([read(), thought(2), read("later"), grep, thought(3)]),
    "Read:2, thought:5, grep:1",
  );
});

test("a pending and a settled clause of the same kind don't merge", () => {
  const reading = clause({ kind: "tool", name: "Read" }, 1, "reading", true);
  assert.equal(
    lineText([read(), reading, read(), reading]),
    "Read:2, reading:2",
  );
});

test("undefined amounts: all undefined stays undefined; mixed sums the defined ones", () => {
  assert.equal(lineText([thought(undefined), thought(undefined)]), "Thought:?");
  assert.equal(lineText([thought(undefined), thought(3)]), "Thought:3");
  assert.equal(lineText([thought(3), thought(undefined)]), "Thought:3");
});

test("no clauses: no line", () => {
  assert.equal(
    coalescedLineComponent([], () => undefined),
    undefined,
  );
});

test("the hint is read at each render", () => {
  let hint = "(ctrl+o to expand)";
  const line = coalescedLineComponent([read()], () => hint);
  const strip = (lines: string[] | undefined): string =>
    (lines ?? []).map(stripAnsi).join("\n");
  assert.match(strip(line?.render(WIDTH)), /Read:1 \(ctrl\+o to expand\)/);
  hint = "(ctrl+t to show)";
  assert.match(strip(line?.render(WIDTH)), /Read:1 \(ctrl\+t to show\)/);
});
