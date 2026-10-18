import {
  type Component,
  Container,
  Spacer,
  Text,
} from "@earendil-works/pi-tui";
import {
  type CoalescedClause,
  sameElementKind,
} from "../../view/element-view/index.ts";
import { ANSI_STYLE } from "../../view/style.ts";
import { withExpandHint } from "../components/expand-hint-line.ts";
import type { TranscriptItem } from "./transcript-item.ts";

/** The item's clauses in a coalesced run; undefined when it stands alone
 *  (user turns, plain items, a streaming assistant). */
export function itemClauses(
  item: TranscriptItem,
): readonly CoalescedClause[] | undefined {
  switch (item.kind) {
    case "plain":
    case "userTurn":
      return undefined;
    case "assistant":
      return item.rendered === undefined
        ? undefined
        : item.component.coalescedClauses();
    case "tool":
    case "attachment":
      return item.component.coalescedClauses();
  }
}

/** Clauses of equal kind merged in order of first appearance; see
 *  CoalescedClause. */
function mergedPhrases(clauses: readonly CoalescedClause[]): string[] {
  const merged: { first: CoalescedClause; amount: number | undefined }[] = [];
  for (const clause of clauses) {
    const entry = merged.find((m) =>
      sameElementKind(m.first.kind, clause.kind),
    );
    if (entry === undefined) {
      merged.push({ first: clause, amount: clause.amount });
    } else if (clause.amount !== undefined) {
      entry.amount = (entry.amount ?? 0) + clause.amount;
    }
  }
  return merged.map(({ first, amount }) => first.phrase(amount, ANSI_STYLE));
}

/**
 * One run as a single line — "Thought for 4s, read 2 files, searched for 1
 * pattern (ctrl+o to expand)" — grey with bold numbers, first letter
 * capitalized; undefined with no clauses (a run of items that render
 * nothing).
 */
export function coalescedLineComponent(
  clauses: readonly CoalescedClause[],
  hint: () => string | undefined,
): Component | undefined {
  const parts = mergedPhrases(clauses);
  if (parts.length === 0) {
    return undefined;
  }
  let line = parts.join(", ");
  line = line.charAt(0).toUpperCase() + line.slice(1);
  const text = new Text("", 1, 0);
  const container = new Container();
  container.addChild(new Spacer(1));
  container.addChild(text);
  // setText drops Text's wrap cache, so it runs only when the hint or the
  // width changes.
  let renderedFor: { hint: string | undefined; width: number } | undefined;
  return {
    render(width) {
      const currentHint = hint();
      if (
        renderedFor === undefined ||
        renderedFor.hint !== currentHint ||
        renderedFor.width !== width
      ) {
        renderedFor = { hint: currentHint, width };
        // The hint is cut into the line rather than wrapped below it; Text's
        // one-column side padding and the leading space leave width - 3.
        const [lineWithHint = line] = withExpandHint(
          [line],
          currentHint,
          width - 3,
          true,
        );
        text.setText(` ${ANSI_STYLE.grey(lineWithHint)}`);
      }
      return container.render(width);
    },
    invalidate() {
      container.invalidate();
    },
  };
}
