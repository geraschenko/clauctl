import assert from "node:assert/strict";
import { test } from "node:test";
import { stripAnsi } from "../../core/generated/text.ts";
import type { ExpansionLevel } from "../../view/element-view/index.ts";
import { ElementComponent } from "../components/element.ts";
import { coalescedRunsComponent } from "./coalesced-runs.ts";
import type { ElementItem, PlainItem } from "./transcript-item.ts";

/** A token_usage attachment at `level`: a clause at coalesced, its
 *  lines above. */
function attachmentItem(level: ExpansionLevel): ElementItem {
  return {
    kind: "element",
    nodeId: undefined,
    component: new ElementComponent(
      {
        kind: "attachment",
        type: "token_usage",
        payload: { used: 1, total: 2, remaining: 1 },
        wireTexts: ["Token usage: 1/2; 1 remaining"],
        malformedHookOutput: undefined,
      },
      () => level,
    ),
  };
}

/** An item that never coalesces, rendering `lines`. */
function plainItem(lines: readonly string[]): PlainItem {
  return {
    kind: "plain",
    nodeId: undefined,
    component: { render: () => [...lines], invalidate() {} },
  };
}

function plainText(lines: readonly string[]): string {
  return lines.map((line) => stripAnsi(line).trim()).join("\n");
}

test("a run of items with clauses draws one line; the grouping is fixed when built", () => {
  const second = attachmentItem("coalesced");
  const parts = [[attachmentItem("coalesced"), second]];
  const runs = coalescedRunsComponent(parts, () => undefined);
  assert.equal(plainText(runs.render(80)), "2×token_usage");
  second.component.setLevelOf(() => "one-line");
  second.component.invalidate();
  assert.equal(plainText(runs.render(80)), "2×token_usage");
  // Grouped anew, the first item's clause is its run's only one.
  assert.equal(
    plainText(coalescedRunsComponent(parts, () => undefined).render(80)),
    "token_usage: 1/2; 1 remaining\ntoken_usage: 1/2; 1 remaining",
  );
});

test("a run of one clause draws as its item at one-line; a hidden item joins no run", () => {
  const runs = coalescedRunsComponent(
    [[attachmentItem("hidden"), attachmentItem("coalesced")]],
    () => "(hint)",
  );
  assert.equal(plainText(runs.render(80)), "token_usage: 1/2; 1 remaining");
});

test("a render asks no item for its clauses", () => {
  const item = attachmentItem("coalesced");
  let clauseCalls = 0;
  const coalescedClauses = item.component.coalescedClauses.bind(item.component);
  item.component.coalescedClauses = () => {
    clauseCalls += 1;
    return coalescedClauses();
  };
  const runs = coalescedRunsComponent([[item]], () => undefined);
  const callsToGroup = clauseCalls;
  runs.render(80);
  runs.render(40);
  assert.equal(clauseCalls, callsToGroup);
});

test("a run ends at its part's edge", () => {
  const runs = coalescedRunsComponent(
    [
      [attachmentItem("coalesced"), attachmentItem("coalesced")],
      [attachmentItem("coalesced"), attachmentItem("coalesced")],
    ],
    () => undefined,
  );
  assert.equal(plainText(runs.render(80)), "2×token_usage\n2×token_usage");
});

test("spaced blocks keep one blank line between them across parts; one-line neighbours touch; the edges keep theirs", () => {
  const runs = coalescedRunsComponent(
    [
      [attachmentItem("collapsed")],
      [],
      [plainItem(["", "banner", ""])],
      [plainItem(["one-line"])],
      [plainItem(["next one-line"])],
      [attachmentItem("coalesced"), attachmentItem("coalesced")],
    ],
    () => undefined,
  );
  assert.equal(
    plainText(runs.render(80)),
    "\ntoken_usage: 1/2; 1 remaining\nToken usage: 1/2; 1 remaining\n\nbanner\n\none-line\nnext one-line\n2×token_usage",
  );
});
