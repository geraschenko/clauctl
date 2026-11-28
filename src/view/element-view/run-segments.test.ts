import assert from "node:assert/strict";
import { test } from "node:test";
import { PLAIN_STYLE } from "../style/index.ts";
import type { CoalescedClause } from "./coalesced-clause.ts";
import { type RunSegment, runSegments } from "./run-segments.ts";

/** An item stands alone (undefined) or contributes clauses. */
type Item = { readonly name: string; readonly clauses?: CoalescedClause[] };

const clause = (label: string): CoalescedClause => ({
  kind: { kind: "tool", name: label },
  pending: false,
  amount: 1,
  phrase: () => label,
});

const alone = (name: string): Item => ({ name });
const coalesced = (name: string, ...labels: string[]): Item => ({
  name,
  clauses: labels.map(clause),
});

/** Each segment as a string: a run as its clause labels, an item by name. */
function shape(items: readonly Item[]): string[] {
  return runSegments(items, (item) => item.clauses).map(
    (segment: RunSegment<Item>) => {
      switch (segment.kind) {
        case "run":
          return `run(${segment.run.map((runMember) => runMember.phrase(1, PLAIN_STYLE)).join(",")})`;
        case "item":
          return segment.item.name;
      }
    },
  );
}

test("items and runs keep their order; an item ends the run", () => {
  assert.deepEqual(
    shape([
      coalesced("a", "Read"),
      coalesced("b", "Grep", "Glob"),
      alone("x"),
      coalesced("c", "Read"),
      alone("y"),
    ]),
    ["run(Read,Grep,Glob)", "x", "run(Read)", "y"],
  );
});

test("an empty clause list joins the run and adds nothing", () => {
  assert.deepEqual(
    shape([coalesced("a", "Read"), coalesced("empty"), coalesced("b", "Grep")]),
    ["run(Read,Grep)"],
  );
});

test("no empty run", () => {
  assert.deepEqual(shape([]), []);
  assert.deepEqual(shape([coalesced("empty")]), []);
  assert.deepEqual(shape([alone("x"), coalesced("empty"), alone("y")]), [
    "x",
    "y",
  ]);
});
