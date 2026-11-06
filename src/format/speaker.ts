/** Who a `format messages` block speaks for: the user for what the user
 *  typed, the assistant for everything else. */

import type { MessageControl } from "../core/session/messages.ts";
import type {
  InterruptMarkerElement,
  UserTurnPartElement,
} from "../view/element/index.ts";

export type Speaker = "user" | "assistant";

export function speakerHeader(speaker: Speaker): string {
  return `== ${speaker} ==`;
}

/** A user message's element: the user's when the human typed it (a
 *  prompt, a slash command, a `!` command) and for a command's output,
 *  which is a result to its command. */
export function userElementSpeaker(
  element: InterruptMarkerElement | UserTurnPartElement,
): Speaker {
  switch (element.kind) {
    case "interruptMarker":
      return "assistant";
    case "userTurnPart":
      switch (element.part.kind) {
        case "prompt":
          return element.textKind === "prompt" ? "user" : "assistant";
        case "slashCommand":
        case "slashCommandOutput":
        case "bashInput":
        case "bashOutput":
          return "user";
        case "contextTag":
          return "assistant";
      }
  }
}

/** A control's speaker: a queued prompt is the user's. */
export function controlSpeaker(control: MessageControl): Speaker {
  switch (control.kind) {
    case "queued_input":
      return "user";
    case "compaction":
    case "model_changed":
    case "permission_mode_changed":
      return "assistant";
  }
}
