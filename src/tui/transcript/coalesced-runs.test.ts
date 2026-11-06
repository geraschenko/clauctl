import assert from "node:assert/strict";
import { test } from "node:test";
import type { Component } from "@earendil-works/pi-tui";
import type { CoalescedClause } from "../../view/element-view/index.ts";
import { stripAnsi } from "../../core/generated/text.ts";
import { coalescedRunsComponent } from "./coalesced-runs.ts";

const read: CoalescedClause = {
  kind: { kind: "tool", name: "Read" },
  pending: false,
  amount: 1,
  phrase: (merged) => `Read:${merged ?? "?"}`,
};

/** An item that joins a run from `minWidth` columns and stands alone
 *  below it, rendering `label`. */
interface FakeItem {
  readonly component: Component;
  readonly minWidth: number;
  readonly widthsAsked: number[];
}

function fakeItem(minWidth: number, label: string): FakeItem {
  return {
    component: { render: () => [label], invalidate() {} },
    minWidth,
    widthsAsked: [],
  };
}

test("items group at the render width, once per width", () => {
  const first = fakeItem(0, "first alone");
  const second = fakeItem(50, "second alone");
  const runs = coalescedRunsComponent(
    [first, second],
    (item, width) => {
      item.widthsAsked.push(width);
      return width >= item.minWidth ? [read] : undefined;
    },
    () => undefined,
  );
  const text = (width: number): string =>
    runs
      .render(width)
      .map((line) => stripAnsi(line).trim())
      .join("\n")
      .trim();
  assert.equal(text(80), "Read:2");
  assert.equal(text(40), "Read:1\nsecond alone");
  assert.equal(text(40), "Read:1\nsecond alone");
  assert.deepEqual(second.widthsAsked, [80, 40]);
});
