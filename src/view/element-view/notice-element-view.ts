import { anomalyReport } from "../../core/agent-state/index.ts";
import {
  PLAIN_DENY_MESSAGE,
  type PermissionResolution,
} from "../../core/protocol/index.ts";
import type { NoticeElement } from "../element/index.ts";
import type { Style } from "../style/index.ts";
import type { LinesLevel } from "./expansion-level.ts";
import type { PresentationContext } from "./presentation-context.ts";
import { plainTextView } from "./text-view.ts";
import { formatToolArguments } from "./tool-view/index.ts";

/** Room for the asked call's arguments: a notice names the call, the
 *  permission dialog shows it. */
const ASKED_CALL_ARGUMENT_CHARS = 200;

/** A notice's text at `level` as `plainTextView` shows text (wrapped,
 *  never cut, at expanded): dim, except a tracker anomaly (warning) and a
 *  model refusal (error). */
export function noticeLines(
  element: NoticeElement,
  level: LinesLevel,
  context: PresentationContext,
): readonly string[] {
  return plainTextView
    .render(noticeText(element), level, context)
    .map(noticeColor(element, context.style));
}

function noticeColor(
  element: NoticeElement,
  style: Style,
): (text: string) => string {
  switch (element.notice) {
    case "trackerAnomaly":
      return style.warning;
    case "modelRefusal":
      return style.error;
    case "compacting":
    case "permissionRequested":
    case "permissionResolved":
    case "turnFailed":
    case "conversationReset":
    case "notification":
    case "informational":
    case "modelChanged":
    case "permissionModeChanged":
      return style.dim;
  }
}

function noticeText(element: NoticeElement): string {
  switch (element.notice) {
    case "compacting":
      return "compacting…";
    case "permissionRequested": {
      const { toolName, input } = element.request;
      return `permission requested: ${toolName} ${formatToolArguments(input, ASKED_CALL_ARGUMENT_CHARS)}`.trimEnd();
    }
    case "permissionResolved":
      return permissionResolutionText(element.resolution);
    case "trackerAnomaly":
      return anomalyReport(element.anomaly, element.bundlePath);
    case "turnFailed":
      return `turn failed: ${element.subtype}`;
    case "conversationReset":
      return "conversation reset";
    case "notification":
      return element.text;
    case "informational":
      return element.content;
    case "modelRefusal":
      return [
        element.content,
        ...(element.category === undefined
          ? []
          : [`category: ${element.category}`]),
        ...(element.explanation === undefined ? [] : [element.explanation]),
        ...(element.fallbackModel === undefined
          ? []
          : [`falling back to ${element.fallbackModel}`]),
      ].join(" — ");
    case "modelChanged":
      return `[model: ${element.from} -> ${element.to}]`;
    case "permissionModeChanged":
      return `[permission-mode: ${element.from} -> ${element.to}]`;
  }
}

/** What happened to an ask, so a client that did not answer it still
 *  sees (decided divergence: claude shows nothing beyond the tool
 *  result). */
function permissionResolutionText(resolution: PermissionResolution): string {
  switch (resolution.behavior) {
    case "allow": {
      const updates = resolution.updatedPermissions?.length ?? 0;
      return updates === 0
        ? "permission allowed"
        : `permission allowed (+${updates} updates)`;
    }
    case "deny":
      return resolution.message === PLAIN_DENY_MESSAGE
        ? "permission denied"
        : `permission denied: ${resolution.message}`;
    case "cancelled":
      return "permission cancelled";
  }
}
