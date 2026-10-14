// Custom, claude-2.1.211-style local-command block (parity spec, phase 5):
//
//   ❯ /login                       (or `❯ ! cmd` for bash passthrough)
//     ⤷  Login successful          captured output, collapsed like a tool
//                                  (one line, or "N lines (ctrl+o to expand)")
//
// The command line reuses the user prompt's ❯ band; the output block reuses
// the tool components' ⤷ formatting and the same ctrl+o expansion. A
// standalone output (no preceding command in the transcript) renders as a
// bare ⤷ block.

import {
  userTurnRendering,
  type ExpansionLevel,
} from "../../view/entry-view/index.ts";
import type { UserTurnView } from "../../view/sdk-render.ts";
import { keyHint } from "../keybindings.ts";
import { CachedLinesComponent } from "./cached-lines.ts";
import { withExpandHint } from "./expand-hint-line.ts";
import { RESULT_BLOCK_STYLE, resultBlockLines } from "./tool-execution.ts";
import { userPromptLines } from "./user-message.ts";

/** The views a command line shows. */
export type CommandView = Extract<
  UserTurnView,
  { kind: "slashCommand" | "bashInput" }
>;

export class UserCommandComponent extends CachedLinesComponent {
  private readonly commandView: CommandView | undefined;
  private output: string | undefined;
  private expansionLevel: ExpansionLevel = "collapsed";

  /** An undefined `commandView` renders a standalone output block. */
  constructor(commandView: CommandView | undefined) {
    super();
    this.commandView = commandView;
  }

  setOutput(text: string): void {
    this.output = text;
  }

  setExpansionLevel(level: ExpansionLevel): void {
    this.expansionLevel = level;
  }

  protected cacheKey(): readonly unknown[] {
    return [
      this.output,
      this.expansionLevel,
      keyHint("app.tools.expand", "to expand"),
    ];
  }

  protected computeLines(width: number): string[] {
    const level = this.expansionLevel;
    if (level === "hidden") {
      return [];
    }
    const context = { maxChars: width };
    const lines = [""];
    if (this.commandView !== undefined) {
      const { header } = userTurnRendering(this.commandView, level, context);
      lines.push(...userPromptLines(header ?? "", width));
    }
    if (this.output !== undefined) {
      const output = userTurnRendering(
        { kind: "commandOutput", text: this.output.trim() },
        level,
        context,
      );
      const drawn = resultBlockLines(
        output.header ?? output.body.map((block) => block.text).join("\n"),
        width,
        RESULT_BLOCK_STYLE,
      ).lines;
      lines.push(
        ...(output.nextLevelShowsMore
          ? withExpandHint(
              drawn,
              keyHint("app.tools.expand", "to expand"),
              width,
              true,
            )
          : drawn),
      );
    }
    return lines;
  }
}
