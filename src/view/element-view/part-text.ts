/** The text a user-turn part carries, independent of level. */

import type { UserTurnPart } from "../sdk-render.ts";

/** The text an output part shows; undefined for other parts and when there
 *  is none (empty bash stdout and stderr). */
export function outputText(part: UserTurnPart): string | undefined {
  switch (part.kind) {
    case "commandOutput":
      return part.text;
    case "bashOutput": {
      const parts = [part.stdout, part.stderr].filter(
        (part) => part.trim() !== "",
      );
      return parts.length > 0 ? parts.join("\n") : undefined;
    }
    default:
      return undefined;
  }
}

/** The one line naming a command part: `/name args` or `! cmd`. */
export function commandLine(part: UserTurnPart): string | undefined {
  switch (part.kind) {
    case "slashCommand":
      return part.args === "" ? part.command : `${part.command} ${part.args}`;
    case "bashInput":
      return `! ${part.command}`;
    default:
      return undefined;
  }
}
