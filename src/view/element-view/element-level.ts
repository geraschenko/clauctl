import type { Element } from "../element/index.ts";
import { abnormalStopReason } from "./abnormal-stop.ts";
import { type ElementKind, userTurnPartElementKind } from "./element-kind.ts";
import type { ExpansionLevel } from "./expansion-level.ts";
import { isAllowFeedback } from "./hook-context.ts";

/** The element's level: `levelOf` of its policy key (a call or result:
 *  its call's `tool(name)`; a hook context: its call's `tool(name)`, or
 *  `attachment:hook_additional_context` without one, until the hook
 *  context key is settled; a user-turn part: its `textKind` or `command`;
 *  the rest: their kind). Allow feedback is user input: a hook context
 *  carrying it, and a call absorbing one, rise to at least collapsed
 *  (hidden stays hidden). So does an element whose message stopped
 *  abnormally. It only raises, so a `levelOf` with a narrower `Level`
 *  keeps it. */
export function elementLevel<Level extends ExpansionLevel>(
  element: Element,
  levelOf: (kind: ElementKind) => Level,
): Level | "collapsed" {
  const level = levelOf(elementKind(element));
  return level !== "hidden" && risesToCollapsed(element)
    ? atLeastCollapsed(level)
    : level;
}

function elementKind(element: Element): ElementKind {
  switch (element.kind) {
    case "thinking":
    case "assistantText":
    case "compactSummary":
    case "compactBoundary":
    case "control":
    case "other":
      return { kind: element.kind };
    case "tool":
    case "toolResult":
      return { kind: "tool", name: element.call.name };
    case "userTurnPart":
      return userTurnPartElementKind(element.part, element.textKind);
    case "interruptMarker":
      return { kind: "interrupt" };
    case "attachment":
      return { kind: "attachment", type: element.type };
    case "hookAdditionalContext":
      return element.call === undefined
        ? { kind: "attachment", type: "hook_additional_context" }
        : { kind: "tool", name: element.call.name };
  }
}

function risesToCollapsed(element: Element): boolean {
  switch (element.kind) {
    case "thinking":
    case "assistantText":
      return abnormalStopReason(element.apiMessageFacts) !== undefined;
    case "tool":
      return (
        abnormalStopReason(element.apiMessageFacts) !== undefined ||
        element.hookContexts.some(isAllowFeedback)
      );
    case "hookAdditionalContext":
      return isAllowFeedback(element.hookAdditionalContext);
    case "toolResult":
    case "userTurnPart":
    case "interruptMarker":
    case "attachment":
    case "compactSummary":
    case "compactBoundary":
    case "control":
    case "other":
      return false;
  }
}

function atLeastCollapsed<Level extends ExpansionLevel>(
  level: Level,
): Level | "collapsed" {
  switch (level) {
    case "coalesced":
    case "one-line":
      return "collapsed";
    case "hidden":
    case "collapsed":
    case "expanded":
      return level;
  }
}
