import type { AgentState, AgentEvent } from "../core/protocol/index.ts";
import type { ExpansionLevel } from "./entry-view/index.ts";

export interface MessageFormatOptions {
  /** The level tool calls and results render at. */
  toolResults: ExpansionLevel;
  maxToolArgChars: number;
}

/** One line of `format events` input: tail's framing. (`format messages`
 * input lines are core/session/file.ts `SessionEntry`s.) */
export type TailRecord = { snapshot: AgentState } | { event: AgentEvent };
