// Custom, pi lineage (coding-agent's assistant-message.ts): renders a
// RenderAssistant's text and thinking through the text block views
// (markdownTextView, thinkingView) at its AssistantExpansionLevels. Rendering improvements arrive
// through the pi-tui package (Markdown); this component keeps only layout:
// - claude-style layout (parity spec): text blocks carry a `●` gutter
//   overlaid on their first line, markdown wraps with no right margin
//   (withClaudeLayout, bottom of file), and outputPad defaults to 2 so
//   continuation/thinking/error lines sit at claude's 2-space indent;
// - a run of thinking blocks renders as one section, or at "coalesced" as
//   one label line (hiddenThinkingLabel) when the message stands alone
//   (coalescedClauses: its clause when it joins a run);
// - stop-reason notices (truncated, aborted, error) after the content.

import {
  Container,
  type MarkdownTheme,
  Spacer,
  Text,
} from "@earendil-works/pi-tui";
import { keyHint } from "../keybindings.ts";
import { theme } from "../theme.ts";
import type { RenderAssistant } from "../../view/element/index.ts";
import {
  ANSI_STYLE,
  ASSISTANT_GLYPH,
  MARKDOWN_THEME,
} from "../../view/style/index.ts";
import {
  type CoalescedClause,
  markdownTextView,
  type ShownLevel,
  type TextKind,
  type TextView,
  thinkingView,
  type ExpansionLevel,
  displayThinkingSeconds,
} from "../../view/element-view/index.ts";

export interface AssistantExpansionLevels {
  readonly text: ExpansionLevel;
  readonly thinking: ExpansionLevel;
}

/** The coalesced thinking of a message that stands alone. The thinking
 *  toggle's key where claude names ctrl+o: decided divergence (we split
 *  the two toggles). */
function hiddenThinkingLabel(seconds: number | undefined): string {
  const label =
    seconds === undefined
      ? "Thinking…"
      : `Thought for ${displayThinkingSeconds(seconds)}s`;
  const hint = keyHint("app.thinking.toggle", "to show");
  return hint === undefined ? label : `${label} ${hint}`;
}

/** The kinds of text an assistant message shows. */
type AssistantTextKind = Extract<TextKind, "markdown" | "thinking">;

/** An assistant text kind's view, and whether its first line takes the
 *  `●` gutter (assistant text does, thinking doesn't). */
function assistantTextLayout(textKind: AssistantTextKind): {
  readonly view: TextView;
  readonly hasGlyph: boolean;
} {
  switch (textKind) {
    case "markdown":
      return { view: markdownTextView, hasGlyph: true };
    case "thinking":
      return { view: thinkingView, hasGlyph: false };
  }
}

const OSC133_ZONE_START = "\x1b]133;A\x07";
const OSC133_ZONE_END = "\x1b]133;B\x07";
const OSC133_ZONE_FINAL = "\x1b]133;C\x07";

/**
 * Component that renders a complete assistant message
 */
export class AssistantMessageComponent extends Container {
  private contentContainer: Container;
  private assistantExpansionLevels: AssistantExpansionLevels;
  private markdownTheme: MarkdownTheme;
  private thinkingSeconds: number | undefined;
  private outputPad: number;
  private lastMessage?: RenderAssistant;
  private hasToolCalls = false;

  constructor(
    message?: RenderAssistant,
    expansionLevels: AssistantExpansionLevels = {
      text: "expanded",
      thinking: "expanded",
    },
    markdownTheme: MarkdownTheme = MARKDOWN_THEME,
    outputPad = 2,
  ) {
    super();

    this.assistantExpansionLevels = expansionLevels;
    this.markdownTheme = markdownTheme;
    this.outputPad = outputPad;

    // Container for text/thinking content
    this.contentContainer = new Container();
    this.addChild(this.contentContainer);

    if (message) {
      this.updateContent(message);
    }
  }

  override invalidate(): void {
    super.invalidate();
    if (this.lastMessage) {
      this.updateContent(this.lastMessage);
    }
  }

  setExpansionLevels(expansionLevels: AssistantExpansionLevels): void {
    this.assistantExpansionLevels = expansionLevels;
    if (this.lastMessage) {
      this.updateContent(this.lastMessage);
    }
  }

  /** The thinking's duration (its entry's timestamp delta). */
  setThinkingSeconds(seconds: number | undefined): void {
    this.thinkingSeconds = seconds;
    if (this.lastMessage) {
      this.updateContent(this.lastMessage);
    }
  }

  /** The message's clauses in a coalesced run at `width`: undefined with
   *  visible text, a visible stop reason, or non-blank thinking above
   *  coalesced; one thinking clause at coalesced (blank thinking
   *  included), or none for a message that shows no thinking. */
  coalescedClauses(width: number): readonly CoalescedClause[] | undefined {
    const message = this.lastMessage;
    if (message === undefined) {
      return [];
    }
    const { text, thinking } = this.assistantExpansionLevels;
    const visibleText =
      text !== "hidden" &&
      message.content.some(
        (block) => block.type === "text" && block.text.trim() !== "",
      );
    // As updateContent: tool components show an error or abort.
    const visibleStop =
      message.stopReason === "length" ||
      ((message.stopReason === "error" || message.stopReason === "aborted") &&
        !message.content.some((block) => block.type === "toolCall"));
    if (visibleText || visibleStop) {
      return undefined;
    }
    const thinkingTexts = message.content.flatMap((block) =>
      block.type === "thinking" ? [block.thinking] : [],
    );
    if (thinkingTexts.length === 0 || thinking === "hidden") {
      return [];
    }
    if (thinking !== "coalesced") {
      // Above coalesced, blank thinking renders nothing (thinkingView).
      return thinkingTexts.every((text) => text.trim() === "") ? [] : undefined;
    }
    const rendering = thinkingView.render(
      thinkingTexts.join("\n\n"),
      thinking,
      {
        style: ANSI_STYLE,
        width: width - this.outputPad,
        markdownTheme: undefined,
        hyperlinks: false,
        thinkingSeconds: this.thinkingSeconds,
      },
    );
    return rendering.level === "coalesced"
      ? [rendering.coalescedClause]
      : undefined;
  }

  setOutputPad(padding: number): void {
    this.outputPad = padding;
    if (this.lastMessage) {
      this.updateContent(this.lastMessage);
    }
  }

  override render(width: number): string[] {
    const lines = super.render(width);
    if (this.hasToolCalls || lines.length === 0) {
      return lines;
    }

    lines[0] = OSC133_ZONE_START + lines[0];
    lines[lines.length - 1] =
      OSC133_ZONE_END + OSC133_ZONE_FINAL + lines[lines.length - 1];
    return lines;
  }

  /** A text view's lines at each render width, behind the output pad;
   *  `●` overlays the pad's first two columns on assistant text above
   *  one-line. */
  private addTextRendering(
    textKind: AssistantTextKind,
    text: string,
    level: ShownLevel,
  ): void {
    const pad = this.outputPad;
    const markdownTheme = this.markdownTheme;
    const { view, hasGlyph } = assistantTextLayout(textKind);
    const hasGutter = hasGlyph && pad >= 2;
    this.contentContainer.addChild({
      render(width: number): string[] {
        const rendering = view.render(text, level, {
          style: ANSI_STYLE,
          width: width - pad,
          markdownTheme,
          hyperlinks: false,
        });
        if (rendering.level === "coalesced") {
          return [];
        }
        return rendering.lines.map((line, index) =>
          index === 0 && hasGutter && rendering.level !== "one-line"
            ? `${ANSI_STYLE.white(ASSISTANT_GLYPH)} ${" ".repeat(pad - 2)}${line}`
            : line === ""
              ? ""
              : `${" ".repeat(pad)}${line}`,
        );
      },
      invalidate(): void {},
    });
  }

  updateContent(message: RenderAssistant): void {
    this.lastMessage = message;

    // Clear content container
    this.contentContainer.clear();

    const { text: textLevel, thinking: thinkingLevel } =
      this.assistantExpansionLevels;
    const rendersContent = (block: RenderAssistant["content"][number]) =>
      (block.type === "text" &&
        block.text.trim() !== "" &&
        textLevel !== "hidden") ||
      (block.type === "thinking" &&
        (block.thinking.trim() !== "" || thinkingLevel === "coalesced") &&
        thinkingLevel !== "hidden");
    const hasVisibleContent = message.content.some(rendersContent);

    if (hasVisibleContent) {
      this.contentContainer.addChild(new Spacer(1));
    }

    // Render content in order
    for (let i = 0; i < message.content.length; i++) {
      const content = message.content[i];
      if (
        content.type === "text" &&
        content.text.trim() &&
        textLevel !== "hidden"
      ) {
        const level = textLevel;
        // Assistant text messages with no background - trim the text
        // Set paddingY=0 to avoid extra spacing before tool executions
        this.addTextRendering("markdown", content.text.trim(), level);
      } else if (content.type === "thinking") {
        const thinkingBlocks: string[] = [];
        for (; i < message.content.length; i++) {
          const thinkingContent = message.content[i];
          if (thinkingContent.type !== "thinking") {
            break;
          }
          const thinking = thinkingContent.thinking.trim();
          if (thinking) {
            thinkingBlocks.push(thinking);
          }
        }
        i--;

        // The coalesced label shows blank thinking too: scrubbed thinking
        // still happened (docs/follow-ups/scrubbed-thinking.md).
        if (
          thinkingLevel === "hidden" ||
          (thinkingBlocks.length === 0 && thinkingLevel !== "coalesced")
        ) {
          continue;
        }

        // Add spacing only when another visible assistant content block follows.
        // This avoids a superfluous blank line before separately-rendered tool execution blocks.
        const hasVisibleContentAfter = message.content
          .slice(i + 1)
          .some(rendersContent);

        if (thinkingLevel === "coalesced") {
          this.contentContainer.addChild(
            new Text(
              theme.italic(
                theme.fg(
                  "thinkingText",
                  hiddenThinkingLabel(this.thinkingSeconds),
                ),
              ),
              this.outputPad,
              0,
            ),
          );
        } else {
          // Render each run of thinking blocks as one section.
          this.addTextRendering(
            "thinking",
            thinkingBlocks.join("\n\n"),
            thinkingLevel,
          );
        }
        if (hasVisibleContentAfter) {
          this.contentContainer.addChild(new Spacer(1));
        }
      }
    }

    // Check if incomplete/failed - show after partial content.
    // For aborted/error tool calls, tool execution components show the error.
    // Length stops can happen before a tool call is complete, so surface them here too.
    const hasToolCalls = message.content.some((c) => c.type === "toolCall");
    this.hasToolCalls = hasToolCalls;
    if (message.stopReason === "length") {
      this.contentContainer.addChild(new Spacer(1));
      this.contentContainer.addChild(
        new Text(
          theme.fg("error", "Response was truncated before completion."),
          this.outputPad,
          0,
        ),
      );
    } else if (!hasToolCalls) {
      if (message.stopReason === "aborted") {
        const abortMessage =
          message.errorMessage && message.errorMessage !== "Request was aborted"
            ? message.errorMessage
            : "Operation aborted";
        this.contentContainer.addChild(new Spacer(1));
        this.contentContainer.addChild(
          new Text(theme.fg("error", abortMessage), this.outputPad, 0),
        );
      } else if (message.stopReason === "error") {
        const errorMsg = message.errorMessage || "Unknown error";
        this.contentContainer.addChild(new Spacer(1));
        this.contentContainer.addChild(
          new Text(theme.fg("error", `Error: ${errorMsg}`), this.outputPad, 0),
        );
      }
    }
  }
}
