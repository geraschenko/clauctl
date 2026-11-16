/**
 * The level each transcript element renders at: the presentation policy
 * and the TUI's toggles.
 */

import type { SessionEntry } from "../../core/session/file.ts";
import type { UserTurnExpansionLevels } from "../components/user-turn.ts";
import type {
  ElementKind,
  ExpansionLevel,
} from "../../view/element-view/index.ts";
import {
  policyLevel,
  type PresentationPolicy,
} from "../../view/presentation-policy/index.ts";

export interface TranscriptToggles {
  readonly toolsExpanded: boolean;
  readonly showThinking: boolean;
  readonly compactSummaryExpanded: boolean;
}

/** The presentation policy's level, adjusted by the toggles: ctrl+o
 *  expands shown tools and commands; ctrl+t expands thinking and lifts
 *  coalesced tools to collapsed. */
export function transcriptLevel(
  elementKind: ElementKind,
  presentationPolicy: PresentationPolicy,
  toggles: TranscriptToggles,
): ExpansionLevel {
  const level = policyLevel(presentationPolicy, elementKind);
  switch (elementKind.kind) {
    case "tool":
      if (level === "hidden") {
        return level;
      }
      if (toggles.toolsExpanded) {
        return "expanded";
      }
      return level === "coalesced" && toggles.showThinking
        ? "collapsed"
        : level;
    case "slashCommand":
    case "slashCommandOutput":
    case "bashInput":
    case "bashOutput":
      return toggles.toolsExpanded && level !== "hidden" ? "expanded" : level;
    case "thinking":
    case "thinkingRedacted":
      return toggles.showThinking ? "expanded" : level;
    case "compactSummary":
      return toggles.compactSummaryExpanded ? "expanded" : level;
    case "prompt":
    case "injected":
    case "assistantText":
    case "compactBoundary":
    case "interrupt":
    case "control":
    case "attachment":
    case "hook":
    case "allowFeedback":
    case "other":
      return level;
  }
}

export function userTurnExpansionLevels(
  presentationPolicy: PresentationPolicy,
  toggles: TranscriptToggles,
): UserTurnExpansionLevels {
  return {
    prompt: transcriptLevel({ kind: "prompt" }, presentationPolicy, toggles),
    injected: transcriptLevel(
      { kind: "injected" },
      presentationPolicy,
      toggles,
    ),
    slashCommand: transcriptLevel(
      { kind: "slashCommand" },
      presentationPolicy,
      toggles,
    ),
    slashCommandOutput: transcriptLevel(
      { kind: "slashCommandOutput" },
      presentationPolicy,
      toggles,
    ),
    bashInput: transcriptLevel(
      { kind: "bashInput" },
      presentationPolicy,
      toggles,
    ),
    bashOutput: transcriptLevel(
      { kind: "bashOutput" },
      presentationPolicy,
      toggles,
    ),
  };
}

/** False for isMeta and isSidechain entries. */
export function transcriptShows(entry: SessionEntry): boolean {
  return entry.isMeta !== true && entry.isSidechain !== true;
}
