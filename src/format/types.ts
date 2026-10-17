import type { AgentState, AgentEvent } from "../core/protocol/index.ts";
import type { PresentationPolicy } from "../view/presentation-policy/index.ts";

export interface MessageFormatOptions {
  presentationPolicy: PresentationPolicy;
  maxToolArgChars: number;
}

/** One line of `format events` input: tail's framing. (`format messages`
 * input lines are core/session/file.ts `SessionEntry`s.) */
export type TailRecord = { snapshot: AgentState } | { event: AgentEvent };
