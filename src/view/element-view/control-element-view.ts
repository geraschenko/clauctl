import { oneLinePrefix, truncateText } from "../../core/generated/text.ts";
import type { ControlElement } from "../element/index.ts";
import type { ShownLevel } from "./expansion-level.ts";
import type { TextRendering } from "./view-rendering.ts";

/** `[model: a -> b]`, `[queued: …]` and the like as the header at every
 *  level, one line within `maxChars`, cut inside its brackets; coalesced
 *  declines to one-line. */
export function renderControl(
  element: ControlElement,
  level: ShownLevel,
  maxChars: number,
): TextRendering {
  const { label, text } = controlParts(element.control);
  const room = maxChars - `[${label}: ]`.length;
  const header = `[${label}: ${truncateText(oneLinePrefix(text, room), room)}]`;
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

function controlParts(control: ControlElement["control"]): {
  label: string;
  text: string;
} {
  switch (control.kind) {
    case "model_changed":
      return { label: "model", text: `${control.from} -> ${control.to}` };
    case "permission_mode_changed":
      return {
        label: "permission-mode",
        text: `${control.from} -> ${control.to}`,
      };
    case "queued_input":
      return { label: "queued", text: control.text };
  }
}
