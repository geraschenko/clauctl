/** The tool-view registry: the only module that imports the views. */

import type { ToolCall } from "../../../core/session/track-tool-calls.ts";
import { agentView } from "./agent.ts";
import { askUserQuestionView } from "./ask-user-question.ts";
import { bashView } from "./bash.ts";
import { defaultToolView } from "./default-tool-view.ts";
import { editView } from "./edit.ts";
import type { ToolInputMap, ToolName } from "./generated.ts";
import { readView } from "./read.ts";
import type { ToolLayoutView, ToolView } from "./tool-view.ts";
import { toolViewOfLayout } from "./tool-view-of-layout.ts";
import { webSearchView } from "./websearch.ts";
import { writeView } from "./write.ts";

const toolLayoutViews: {
  [K in ToolName]?: ToolLayoutView<ToolInputMap[K]>;
} = {
  Agent: agentView,
  AskUserQuestion: askUserQuestionView,
  Bash: bashView,
  Edit: editView,
  Read: readView,
  WebSearch: webSearchView,
  Write: writeView,
};

/** The single type-erasure point: views are written against their generated
 *  input types, callers hold runtime args as unknown. Views treat args
 *  defensively (args.ts stringArg) — the wire payload is untrusted, so the
 *  lookup is by own property (a tool named `constructor` is unknown, not
 *  a function). */
export function toolViewFor(name: string): ToolView<unknown> {
  const view = Object.hasOwn(toolLayoutViews, name)
    ? (toolLayoutViews as Record<string, ToolLayoutView<unknown> | undefined>)[
        name
      ]
    : undefined;
  return toolViewOfLayout(view ?? defaultToolView);
}

/** The call a result renders through when its call is unknown (a stream
 *  joined mid-turn, a resumed session's earlier calls). */
export const UNKNOWN_TOOL_CALL: ToolCall = { name: "tool", input: undefined };
