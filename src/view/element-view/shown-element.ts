/** Elements at the level they show at, decided before rendering. */

import type { Element } from "../element/index.ts";
import type { CoalescedClause } from "./coalesced-clause.ts";
import type { ElementKind } from "./element-kind.ts";
import { elementLevel } from "./element-level.ts";
import { elementView } from "./element-view.ts";
import type {
  ExpansionLevel,
  LinesLevel,
  ShownLevel,
} from "./expansion-level.ts";

/** An element at the level it shows at; at coalesced with its clause, so
 *  no sink asks a view for a clause it might lack. */
export type ShownElement =
  | {
      readonly element: Element;
      readonly level: "coalesced";
      readonly clause: CoalescedClause;
    }
  | { readonly element: Element; readonly level: LinesLevel };

/** The element at `elementLevel`, coalesced only with a clause: a failed
 *  call (or its result) declines to collapsed, any other element without
 *  a clause to one-line; undefined when hidden. */
export function shownElement(
  element: Element,
  levelOf: (elementKind: ElementKind) => ExpansionLevel,
): ShownElement | undefined {
  const level = elementLevel(element, levelOf);
  return level === "hidden" ? undefined : showAtLevel(element, level);
}

/** The element at `level` as `shownElement` declines it: coalesced only
 *  with a clause. For a sink that holds a level `elementLevel` gave. */
export function showAtLevel(element: Element, level: ShownLevel): ShownElement {
  switch (level) {
    case "coalesced": {
      if (isFailedCall(element)) {
        return { element, level: "collapsed" };
      }
      const clause = elementView.clause(element);
      return clause !== undefined
        ? { element, level, clause }
        : { element, level: "one-line" };
    }
    case "one-line":
    case "collapsed":
    case "expanded":
      return { element, level };
  }
}

/** The elements' `shownElement`s, hidden ones dropped. */
export function shownElements(
  elements: readonly Element[],
  levelOf: (elementKind: ElementKind) => ExpansionLevel,
): ShownElement[] {
  return elements.flatMap((element) => shownElement(element, levelOf) ?? []);
}

/** A call or result whose result is an error: its error shows. */
function isFailedCall(element: Element): boolean {
  return (
    (element.kind === "tool" || element.kind === "toolResult") &&
    element.result?.isError === true
  );
}
