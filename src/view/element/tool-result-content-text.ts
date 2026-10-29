import type { ToolResult } from "./element.ts";

/** A result's content as text: a string as is; otherwise its blocks in
 *  order, joined by newlines, a text block as its text and any other block
 *  as `[<type>]` (`[image]`, `[document]`, …). */
export function toolResultContentText(content: ToolResult["content"]): string {
  return typeof content === "string"
    ? content
    : content
        .map((block) =>
          block.type === "text" && typeof block.text === "string"
            ? block.text
            : `[${block.type}]`,
        )
        .join("\n");
}
