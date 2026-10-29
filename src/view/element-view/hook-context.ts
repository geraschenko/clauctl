import {
  allowFeedbackOf,
  hookContextDisplayText,
} from "../../core/protocol/index.ts";
import type { HookAdditionalContext } from "../../core/session/file.ts";
import type { ViewBlock } from "./view-rendering.ts";

/** The context's text: its lines joined. */
export function hookContextText(context: HookAdditionalContext): string {
  return context.content.join("\n");
}

/** The context carries the user's typed allow feedback (clauctl's own
 *  hook): user input, shown at least collapsed and never cut. */
export function isAllowFeedback(context: HookAdditionalContext): boolean {
  return allowFeedbackOf(hookContextText(context)) !== undefined;
}

/** A hook context as a body block: allow feedback as the user typed it
 *  (never cut), any other context under its hook name. */
export function hookContextBlock(context: HookAdditionalContext): ViewBlock {
  const text = hookContextDisplayText(
    context.hookName,
    hookContextText(context),
  );
  return isAllowFeedback(context)
    ? { text, kind: "hookContext", isConversation: true }
    : { text, kind: "hookContext" };
}
