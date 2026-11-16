import type { Element } from "../element/index.ts";
import { abnormalStopReason } from "./abnormal-stop.ts";
import { type ElementKind, userTurnPartElementKind } from "./element-kind.ts";
import type { ExpansionLevel } from "./expansion-level.ts";
import { isAllowFeedback } from "./hook-output-block.ts";

/** The element's level: `levelOf` of its policy key (elementKind), except
 *  that a hook output of a hidden call is hidden with it. A call absorbing
 *  allow feedback rises to at least collapsed (hidden stays hidden), as
 *  does an element whose message stopped abnormally. Its result is
 *  `levelOf`'s (the call's, for a hidden call's hook output) or collapsed,
 *  so a `levelOf` with a narrower `Level` keeps it. */
export function elementLevel<Level extends ExpansionLevel>(
  element: Element,
  levelOf: (elementKind: ElementKind) => Level,
): Level | "collapsed" {
  // Returning the call's own level keeps the `Level` type: `"hidden"` is
  // not a `Level` to tsc (format events' levelOf never gives hidden).
  if (element.kind === "hookOutput" && element.call !== undefined) {
    const callLevel = levelOf({ kind: "tool", name: element.call.name });
    if (callLevel === "hidden") {
      return callLevel;
    }
  }
  const level = levelOf(elementKind(element));
  return level !== "hidden" && risesToCollapsed(element)
    ? atLeastCollapsed(level)
    : level;
}

/** The element's policy key (a call or result: its call's `tool(name)`;
 *  a hook output: `allowFeedback` or `hook(event, output)`; a user-turn
 *  part: its `textKind` for text, else the part's kind; the rest: their
 *  kind). */
export function elementKind(element: Element): ElementKind {
  switch (element.kind) {
    case "thinking":
      return {
        kind:
          element.thinkingTime.kind === "thought" && element.text.trim() === ""
            ? "thinkingRedacted"
            : "thinking",
      };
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
    case "hookOutput":
      return isAllowFeedback(element.hookOutput)
        ? { kind: "allowFeedback" }
        : {
            kind: "hook",
            event: element.hookOutput.hookEvent,
            output: element.hookOutput.detail.kind,
          };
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
        element.hookOutputs.some(isAllowFeedback)
      );
    case "hookOutput":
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
