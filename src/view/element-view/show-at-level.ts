/** Each element's shown level, decided before rendering. */

import type { HookOutput } from "../../core/session/hook-output.ts";
import type { Element, ToolElement } from "../element/index.ts";
import type { ElementKind } from "./element-kind.ts";
import { attachedHookOutputLevel, elementLevel } from "./element-level.ts";
import { elementView } from "./element-view.ts";
import type {
  ExpansionLevel,
  LinesLevel,
  ShownLevel,
} from "./expansion-level.ts";
import type {
  LinesShownElement,
  ShownElement,
  ShownHookOutput,
} from "./shown-element.ts";

/** The element at `elementLevel`, coalesced only with a clause: a failed
 *  call (or its result) declines to collapsed, any other element without
 *  a clause to one-line; undefined when hidden. */
export function shownElement(
  element: Element,
  levelOf: (elementKind: ElementKind) => LinesLevel,
): LinesShownElement;
export function shownElement(
  element: Element,
  levelOf: (elementKind: ElementKind) => ExpansionLevel,
): ShownElement | undefined;
export function shownElement(
  element: Element,
  levelOf: (elementKind: ElementKind) => ExpansionLevel,
): ShownElement | undefined {
  const level = elementLevel(element, levelOf);
  if (level === "hidden") {
    return undefined;
  }
  return element.kind === "tool"
    ? shownTool(element, level, levelOf)
    : showAtLevel(element, level);
}

/** The element at `level` as `shownElement` declines it: coalesced only
 *  with a clause. For a sink that holds a level `elementLevel` gave; a
 *  tool, whose hook outputs take levels of their own, goes through
 *  `shownTool`. */
export function showAtLevel(
  element: Exclude<Element, ToolElement>,
  level: LinesLevel,
): LinesShownElement;
export function showAtLevel(
  element: Exclude<Element, ToolElement>,
  level: ShownLevel,
): ShownElement;
export function showAtLevel(
  element: Exclude<Element, ToolElement>,
  level: ShownLevel,
): ShownElement {
  switch (level) {
    case "coalesced": {
      if (isFailedResult(element)) {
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

/** The call at `level` as `shownElement` declines it (a failed call to
 *  collapsed, so its error shows), its attached hook outputs at their
 *  `attachedHookOutputLevel`s under the level it shows at. */
export function shownTool(
  tool: ToolElement,
  level: LinesLevel,
  levelOf: (elementKind: ElementKind) => ExpansionLevel,
): LinesShownElement;
export function shownTool(
  tool: ToolElement,
  level: ShownLevel,
  levelOf: (elementKind: ElementKind) => ExpansionLevel,
): ShownElement;
export function shownTool(
  tool: ToolElement,
  level: ShownLevel,
  levelOf: (elementKind: ElementKind) => ExpansionLevel,
): ShownElement {
  if (level === "coalesced") {
    // A failed call gives no clause.
    const clause = elementView.clause(tool);
    return clause !== undefined
      ? { element: tool, level, clause }
      : shownTool(
          tool,
          tool.result?.isError === true ? "collapsed" : "one-line",
          levelOf,
        );
  }
  return {
    element: tool,
    level,
    hookOutputs: tool.hookOutputs.flatMap(
      (hookOutput) => shownHookOutput(hookOutput, level, levelOf) ?? [],
    ),
  };
}

/** A coalesced element as it shows when no other clause joins its run:
 *  at one-line. Any other shown element unchanged. */
export function shownOutsideRun(
  shownElement: ShownElement,
  levelOf: (elementKind: ElementKind) => ExpansionLevel,
): LinesShownElement {
  if (shownElement.level !== "coalesced") {
    return shownElement;
  }
  const { element } = shownElement;
  return element.kind === "tool"
    ? shownTool(element, "one-line", levelOf)
    : showAtLevel(element, "one-line");
}

function shownHookOutput(
  hookOutput: HookOutput,
  callLevel: LinesLevel,
  levelOf: (elementKind: ElementKind) => ExpansionLevel,
): ShownHookOutput | undefined {
  const level = attachedHookOutputLevel(hookOutput, callLevel, levelOf);
  switch (level) {
    case "hidden":
      return undefined;
    case "coalesced":
      return { hookOutput, level: "one-line" };
    case "one-line":
    case "collapsed":
    case "expanded":
      return { hookOutput, level };
  }
}

/** The elements' `shownElement`s, hidden ones dropped. */
export function shownElements(
  elements: readonly Element[],
  levelOf: (elementKind: ElementKind) => ExpansionLevel,
): ShownElement[] {
  return elements.flatMap((element) => shownElement(element, levelOf) ?? []);
}

/** A result whose result is an error: its error shows. */
function isFailedResult(element: Element): boolean {
  return element.kind === "toolResult" && element.result.isError;
}
