import type { ControlElement } from "../element/index.ts";
import { oneLineClip } from "../style/index.ts";
import type { ShownLevel } from "./expansion-level.ts";
import {
  type PresentationContext,
  singleLineRendering,
  type ElementRendering,
} from "./element-rendering.ts";

/** `[model: a -> b]`, `[queued: …]` and the like as one line at every
 *  level within the width, cut inside its brackets; coalesced
 *  declines to one-line. */
export function renderControl(
  element: ControlElement,
  level: ShownLevel,
  context: PresentationContext,
): ElementRendering {
  const { label, text } = controlParts(element.control);
  const room = Math.max(1, context.width - `[${label}: ]`.length);
  const line = `[${label}: ${oneLineClip(text, room)}]`;
  return singleLineRendering(line, level);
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
