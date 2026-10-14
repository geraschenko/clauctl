import type { RenderAssistant } from "../../view/render-types.ts";

export function hasThinking(rendered: RenderAssistant): boolean {
  return rendered.content.some(
    (block) => block.type === "thinking" && block.thinking.trim() !== "",
  );
}
