import type { AgentState, AgentEvent } from "../core/protocol/index.ts";

export interface MessageFormatOptions {
  // TDC: why do we have two sets of terminology. Let's use "collapsed" and "expanded" here.
  /** The tool body level: "summary" collapsed, "full" expanded. */
  toolResults: "summary" | "full";
  maxToolArgChars: number;
}

/** One line of `format events` input: tail's framing. (`format messages`
 * input lines are core/session/file.ts `SessionEntry`s.) */
export type TailRecord = { snapshot: AgentState } | { event: AgentEvent };
