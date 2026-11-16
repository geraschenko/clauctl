import type { ControlElement } from "../element/index.ts";
import { oneLineClip } from "../style/index.ts";
import type { PresentationContext } from "./presentation-context.ts";

/** `[model: a -> b]`, `[queued: …]` and the like as one line at every
 *  level within the width, cut inside its brackets. */
export function controlLines(
  element: ControlElement,
  context: PresentationContext,
): readonly string[] {
  const { label, text } = controlParts(element.control);
  const room = Math.max(1, context.width - `[${label}: ]`.length);
  const line = `[${label}: ${oneLineClip(text, room)}]`;
  return [line];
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
