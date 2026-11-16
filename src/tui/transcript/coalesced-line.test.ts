import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  CoalescedClause,
  CoalescedRun,
  ElementKind,
} from "../../view/element-view/index.ts";
import { stripAnsi } from "../../core/generated/text.ts";
import { coalescedRunLines } from "./coalesced-line.ts";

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

function lineText(run: CoalescedRun, hint?: string): string {
  return coalescedRunLines(run, hint, WIDTH).map(stripAnsi).join("\n").trim();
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

test("the hint ends the run's line", () => {
  assert.equal(
    lineText([read()], "(ctrl+o to expand)"),
    "Read:1 (ctrl+o to expand)",
  );
});

test("an undefined amount adds nothing to its kind's sum", () => {
  assert.equal(
    lineText([thought(100), { ...thought(0), amount: undefined }, thought(50)]),
    "Thought:150",
  );
});
