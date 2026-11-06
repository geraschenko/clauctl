// Custom (formerly a verbatim port of pi coding-agent's user-message.ts;
// taken out of scripts/update-ports.sh when it stopped tracking pi's
// layout). Renders claude 2.1.280's user-prompt look —
//
//   ❯ prompt text, word-wrapped,
//     continuation lines indented 2
//
// inline markdown styled with its markers consumed (`code`, **bold**,
// *italic*; block markdown stays verbatim), `❯ ` gutter in dark grey,
// white text, all content cells on claude's background band; one leading
// blank line (every transcript block leads with one, giving claude's
// exactly-one-blank spacing). Colors/formats captured by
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
  userTurnPartView,
  type ExpansionLevel,
} from "../../view/element-view/index.ts";
import type { UserTurnPart } from "../../view/element/index.ts";

/** The parts a prompt band shows: a user's words. */
export type PromptPart = Extract<
  UserTurnPart,
  { kind: "prompt" | "contextTag" }
>;

const OSC133_ZONE_START = "\x1b]133;A\x07";
const OSC133_ZONE_END = "\x1b]133;B\x07";
const OSC133_ZONE_FINAL = "\x1b]133;C\x07";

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
  private readonly promptPart: PromptPart;
  private expansionLevel: ExpansionLevel;

  constructor(promptPart: PromptPart, level: ExpansionLevel) {
    super();
    this.promptPart = promptPart;
    this.expansionLevel = level;
  }

  setExpansionLevel(level: ExpansionLevel): void {
    this.expansionLevel = level;
  }

  protected cacheKey(): readonly unknown[] {
    return [this.expansionLevel];
  }

  protected computeLines(width: number): string[] {
    if (this.expansionLevel === "hidden") {
      return [];
    }
    // No expand hint: claude shows none on a prompt.
    const rendering = userTurnPartView.render(
      this.promptPart,
      this.expansionLevel,
      {
        style: ANSI_STYLE,
        width: width - USER_GUTTER_WIDTH,
        markdownTheme: MARKDOWN_THEME,
        hyperlinks: false,
      },
    );
    const promptLines =
      rendering.level === "coalesced" || rendering.lines.length === 0
        ? [""]
        : rendering.lines;
    const out = ["", ...bandLines(promptLines)];
    out[0] = OSC133_ZONE_START + out[0];
    out[out.length - 1] =
      OSC133_ZONE_END + OSC133_ZONE_FINAL + out[out.length - 1];
    return out;
  }
}
