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

import { collapsedOutputSummary } from "../../format/entry-view/index.ts";
import { expandHint } from "../keybindings.ts";
import { countLines } from "../../core/generated/text.ts";
import { CachedLinesComponent } from "./cached-lines.ts";
import { withExpandHint } from "./expand-hint-line.ts";
import { RESULT_BLOCK_STYLE, resultBlockLines } from "./tool-execution.ts";
import { userPromptLines } from "./user-message.ts";

export class UserCommandComponent extends CachedLinesComponent {
  private readonly commandLine: string | undefined;
  private output: string | undefined;
  private expanded = false;

  /** `commandLine` is the full display line after the gutter (`/name args`
   *  or `! cmd`); undefined renders a standalone output block. */
  constructor(commandLine: string | undefined) {
    super();
    this.commandLine = commandLine;
  }

  setOutput(text: string): void {
    this.output = text;
  }

  setExpanded(expanded: boolean): void {
    this.expanded = expanded;
  }

  protected cacheKey(): readonly unknown[] {
    return [this.output, this.expanded, expandHint("to expand")];
  }

  protected computeLines(width: number): string[] {
    const lines = [""];
    if (this.commandLine !== undefined) {
      lines.push(...userPromptLines(this.commandLine, width));
    }
    if (this.output !== undefined) {
      const content = this.output.trim();
      const drawn = resultBlockLines(
        this.expanded ? content : collapsedOutputSummary(content),
        width,
        RESULT_BLOCK_STYLE,
      ).lines;
      lines.push(
        ...(!this.expanded && countLines(content) > 1
          ? withExpandHint(drawn, expandHint("to expand"), width, true)
          : drawn),
      );
    }
    return lines;
  }
}
