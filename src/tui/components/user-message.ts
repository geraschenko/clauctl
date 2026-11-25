// Custom (formerly a verbatim port of pi coding-agent's user-message.ts;
// taken out of scripts/update-ports.sh when it stopped tracking pi's
// layout). Renders claude 2.1.280's user-prompt look —
//
//   ❯ prompt text, word-wrapped,
//     continuation lines indented 2
//
// inline markdown styled with its markers consumed (`code`, **bold**,
// *italic*; block markdown stays verbatim), `❯ ` gutter in dark grey,
// white text, all content cells on claude's background band; no leading
// blank line (its placer adds the gap, spacing.ts). Colors/formats captured by
// scripts/tui-parity/ (claude-derived: update against fresh captures on
// claude version bumps). pi lineage: the Component shape and the OSC 133
// zone markers.

import { CachedLinesComponent } from "./cached-lines.ts";
import {
  ANSI_STYLE,
  MARKDOWN_THEME,
  USER_GLYPH,
} from "../../view/style/index.ts";
import {
  type ElementKind,
  elementLevel,
  elementView,
  type ExpansionLevel,
  showAtLevel,
} from "../../view/element-view/index.ts";
import type {
  UserTurnPart,
  UserTurnPartElement,
} from "../../view/element/index.ts";
import { withPromptZone } from "./prompt-zone.ts";

/** The parts a prompt band shows: a user's words. */
export type PromptPart = Extract<
  UserTurnPart,
  { kind: "prompt" | "contextTag" }
>;

/** A part a prompt band shows, as its element. */
export type PromptPartElement = UserTurnPartElement & {
  readonly part: PromptPart;
};

/** Gutter width: `❯ ` on the first line, 2 spaces on continuations. */
export const USER_GUTTER_WIDTH = 2;

/** The prompt band's `❯ ` gutter. */
const userGutter = (text: string): string => `\x1b[38;5;239m${text}\x1b[39m`;
/** Background band behind user-prompt content cells. */
const userBg = (text: string): string => `\x1b[48;5;237m${text}\x1b[49m`;
/** Puts already-styled content lines on the prompt band: `❯ ` gutter on the
 *  first line, 2-space indent on continuations, background across the
 *  content cells. */
export function bandLines(lines: readonly string[]): string[] {
  return lines.map((line, index) => {
    const gutter =
      index === 0
        ? userGutter(`${USER_GLYPH} `)
        : " ".repeat(USER_GUTTER_WIDTH);
    return userBg(gutter + line);
  });
}

export class UserMessageComponent extends CachedLinesComponent {
  private readonly promptElement: PromptPartElement;
  private levelOf: (elementKind: ElementKind) => ExpansionLevel;

  constructor(
    promptElement: PromptPartElement,
    levelOf: (elementKind: ElementKind) => ExpansionLevel,
  ) {
    super();
    this.promptElement = promptElement;
    this.levelOf = levelOf;
  }

  setLevelOf(levelOf: (elementKind: ElementKind) => ExpansionLevel): void {
    this.levelOf = levelOf;
  }

  protected cacheKey(): readonly unknown[] {
    return [this.levelOf];
  }

  protected computeLines(width: number): string[] {
    const level = elementLevel(this.promptElement, this.levelOf);
    if (level === "hidden") {
      return [];
    }
    const shown = showAtLevel(this.promptElement, level);
    // No expand hint: claude shows none on a prompt. A prompt gives no
    // clause, so coalesced shows it at one-line (`showAtLevel`).
    const lines =
      shown.level === "coalesced"
        ? []
        : elementView.render(shown, {
            style: ANSI_STYLE,
            width: width - USER_GUTTER_WIDTH,
            markdownTheme: MARKDOWN_THEME,
            hyperlinks: false,
          });
    const promptLines = lines.length === 0 ? [""] : lines;
    return withPromptZone(bandLines(promptLines));
  }
}
