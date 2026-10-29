import { oneLinePrefix } from "../../core/generated/text.ts";
import type { HookAdditionalContextElement } from "../element/index.ts";
import type { ShownLevel } from "./expansion-level.ts";
import { hookContextBlock } from "./hook-context.ts";
import type { TextRendering } from "./view-rendering.ts";

/** One-line: the hook context's text; above: its hook context block. */
export function renderHookContext(
  element: HookAdditionalContextElement,
  level: ShownLevel,
  maxChars: number,
): TextRendering {
  const block = hookContextBlock(element.hookAdditionalContext);
  switch (level) {
    case "coalesced":
    case "one-line":
      return {
        level: "one-line",
        header: oneLinePrefix(block.text, maxChars),
        nextLevelShowsMore: block.text.includes("\n"),
      };
    case "collapsed":
      return {
        level,
        header: undefined,
        body: [block],
        nextLevelShowsMore: false,
      };
    case "expanded":
      return { level, header: undefined, body: [block] };
  }
}
