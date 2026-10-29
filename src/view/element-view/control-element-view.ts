import { oneLinePrefix } from "../../core/generated/text.ts";
import type { ControlElement } from "../element/index.ts";
import type { ShownLevel } from "./expansion-level.ts";
import type { TextRendering } from "./view-rendering.ts";

/** `[model: a -> b]`, `[queued: …]` and the like as the header at every
 *  level; coalesced declines to one-line. */
export function renderControl(
  element: ControlElement,
  level: ShownLevel,
  maxChars: number,
): TextRendering {
  const header = oneLinePrefix(controlText(element.control), maxChars);
  switch (level) {
    case "coalesced":
    case "one-line":
      return { level: "one-line", header, nextLevelShowsMore: false };
    case "collapsed":
      return { level, header, body: [], nextLevelShowsMore: false };
    case "expanded":
      return { level, header, body: [] };
  }
}

function controlText(control: ControlElement["control"]): string {
  switch (control.kind) {
    case "model_changed":
      return `[model: ${control.from} -> ${control.to}]`;
    case "permission_mode_changed":
      return `[permission-mode: ${control.from} -> ${control.to}]`;
    case "queued_input":
      return `[queued: ${control.text}]`;
  }
}
