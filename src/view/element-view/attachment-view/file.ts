// The file-like attachments (`file`, `edited_text_file`,
// `compact_file_reference`, `nested_memory`, `already_read_file`,
// `directory`): summarized by their path.

import type { AttachmentView } from "./attachment-view.ts";
import { wireTextRendering } from "./wire-text-rendering.ts";
import { stringField } from "../../payload.ts";
import { oneLinePrefix } from "../../../core/generated/text.ts";

interface FileAttachmentPayload {
  displayPath?: string;
  filename?: string;
  path?: string;
}

export const fileView: AttachmentView<FileAttachmentPayload> = {
  render: (payload, wireTexts, level, context) =>
    wireTextRendering(
      context.type,
      summary(payload, context.width),
      wireTexts,
      level,
      context,
    ),
};

function summary(payload: FileAttachmentPayload, width: number): string {
  return oneLinePrefix(
    stringField(payload, "displayPath") ??
      stringField(payload, "filename") ??
      stringField(payload, "path") ??
      "",
    width,
  );
}
