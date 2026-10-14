/**
 * The level each transcript element renders at, from the TUI's toggles.
 * TODO(presentation policy stage 3): replace with the policy's level(kind).
 */

import type { SessionEntry } from "../../core/session/file.ts";
import type { AssistantExpansionLevels } from "../components/assistant-message.ts";
import type { UserTurnExpansionLevels } from "../components/user-turn.ts";
import {
  type ElementKind,
  type ExpansionLevel,
  READ_ONLY_TOOLS,
} from "../../view/entry-view/index.ts";

export interface TranscriptToggles {
  readonly toolsExpanded: boolean;
  readonly showThinking: boolean;
  readonly compactSummaryExpanded: boolean;
}

/** The stand-in for the policy's level(kind). Read-only tools coalesce
 *  only while thinking is hidden, as today's fold. */
export function transcriptLevel(
  kind: ElementKind,
  toggles: TranscriptToggles,
): ExpansionLevel {
  switch (kind.kind) {
    case "tool":
      if (toggles.toolsExpanded) {
        return "expanded";
      }
      return READ_ONLY_TOOLS.has(kind.name) && !toggles.showThinking
        ? "coalesced"
        : "collapsed";
    case "command":
      return toggles.toolsExpanded ? "expanded" : "collapsed";
    case "thinking":
      return toggles.showThinking ? "expanded" : "coalesced";
    case "compactSummary":
      return toggles.compactSummaryExpanded ? "expanded" : "collapsed";
    case "prompt":
    case "assistantText":
      return "expanded";
    case "attachment":
      // TODO(presentation policy stage 3): the per-type audit (e.g. file
      // reads coalesced).
      return "hidden";
  }
}

export function assistantExpansionLevels(
  toggles: TranscriptToggles,
): AssistantExpansionLevels {
  return {
    text: transcriptLevel({ kind: "assistantText" }, toggles),
    thinking: transcriptLevel({ kind: "thinking" }, toggles),
  };
}

export function userTurnExpansionLevels(
  toggles: TranscriptToggles,
): UserTurnExpansionLevels {
  return {
    prompt: transcriptLevel({ kind: "prompt" }, toggles),
    command: transcriptLevel({ kind: "command" }, toggles),
  };
}

/** False for isMeta and isSidechain entries. */
export function transcriptShows(entry: SessionEntry): boolean {
  return entry.isMeta !== true && entry.isSidechain !== true;
}
