// `hook_success`: `{hookEvent, exitCode, stdout, content, …}`; `stdout`
// may be absent while `content` carries the output.

import type { AttachmentView } from "./attachment-view.ts";
import { wireTextRendering } from "./wire-text-rendering.ts";
import { numberField, sourcePrefix, stringField } from "../../payload.ts";
import { oneLinePrefix } from "../../../core/generated/text.ts";

interface HookSuccessPayload {
  hookEvent?: string;
  exitCode?: number;
  stdout?: string;
  content?: string;
}

export const hookSuccessView: AttachmentView<HookSuccessPayload> = {
  render: (payload, wireTexts, level, context) =>
    wireTextRendering(
      context.type,
      summary(payload, context.maxChars),
      wireTexts,
      level,
    ),
};

function summary(payload: HookSuccessPayload, maxChars: number): string {
  const head = `${stringField(payload, "hookEvent") ?? ""} exit ${numberField(payload, "exitCode") ?? "?"}`;
  const output =
    stringField(payload, "stdout") ?? stringField(payload, "content") ?? "";
  const firstLine = sourcePrefix(output, maxChars).split("\n", 1)[0]!.trim();
  return oneLinePrefix(
    firstLine === "" ? head : `${head}: ${firstLine}`,
    maxChars,
  );
}
