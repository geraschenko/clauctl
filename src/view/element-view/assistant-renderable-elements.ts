import type { RenderAssistant, ToolResult } from "../element/index.ts";
import type { Style } from "../style/index.ts";
import { blockElementKind } from "./element-kind.ts";
import type { RenderableElement } from "./renderable-element.ts";
import { markdownTextView, thinkingView } from "./text-view.ts";
import { toolViewFor } from "./tool-view/index.ts";

export interface AssistantRenderableElementContext {
  readonly cwd: string | undefined;
  readonly maxChars: number;
  readonly style: Style;
  /** The message's thinking duration (its timestamp delta); its first
   *  thinking block carries it, so a run line counts it once. */
  readonly thinkingSeconds?: number;
  /** A call's result as far as the sink knows it; undefined while
   *  pending. */
  readonly resultOf: (toolCallId: string) => ToolResult | undefined;
}

/** One element per content block, in order; a tool call renders with
 *  `resultOf(id)` as it stands when `render` is called. */
export function assistantRenderableElements(
  rendered: RenderAssistant,
  context: AssistantRenderableElementContext,
): RenderableElement[] {
  const { maxChars } = context;
  const firstThinking = rendered.content.findIndex(
    (block) => block.type === "thinking",
  );
  return rendered.content.map((block, index) => ({
    kind: blockElementKind(block),
    render: (level) => {
      switch (block.type) {
        case "thinking": {
          const thinkingSeconds =
            index === firstThinking ? context.thinkingSeconds : undefined;
          return thinkingView.render(block.thinking, level, {
            maxChars,
            ...(thinkingSeconds === undefined ? {} : { thinkingSeconds }),
          });
        }
        case "text":
          return markdownTextView.render(block.text, level, { maxChars });
        case "toolCall":
          return toolViewFor(block.name).render(
            block.arguments,
            level,
            { cwd: context.cwd, style: context.style, toolName: block.name },
            context.resultOf(block.id),
          );
      }
    },
  }));
}
