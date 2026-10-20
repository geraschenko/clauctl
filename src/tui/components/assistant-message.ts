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
  type Component,
  Container,
  Markdown,
  type MarkdownTheme,
  Spacer,
  Text,
  TruncatedText,
} from "@earendil-works/pi-tui";
import { ANSI_STYLE } from "../../view/style.ts";
import { keyHint } from "../keybindings.ts";
import { ASSISTANT_GLYPH } from "../../view/glyphs.ts";
import { getMarkdownTheme, theme } from "../theme.ts";
import type { RenderAssistant } from "../../view/render-types.ts";
import {
  type CoalescedClause,
  markdownTextView,
  renderingBody,
  renderingHeader,
  thinkingView,
  type ExpansionLevel,
  type TextRendering,
  type ViewBlock,
  displayThinkingSeconds,
} from "../../view/element-view/index.ts";

/** The one-line header scans the whole text; TruncatedText cuts it at the
 *  render width, which updateContent does not know. */
const ONE_LINE_SCAN = { maxChars: Number.POSITIVE_INFINITY };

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
    markdownTheme: MarkdownTheme = getMarkdownTheme(),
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

  /** The message's clauses in a coalesced run: undefined with visible
   *  text, a visible stop reason, or non-blank thinking above coalesced;
   *  one thinking clause at coalesced (blank thinking included), or none
   *  for a message that shows no thinking. */
  coalescedClauses(): readonly CoalescedClause[] | undefined {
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
        maxChars: 0,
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

  private addTextRendering(rendering: TextRendering): void {
    const header = renderingHeader(rendering);
    if (header !== undefined) {
      this.contentContainer.addChild(
        new TruncatedText(header, this.outputPad, 0),
      );
    }
    for (const block of renderingBody(rendering)) {
      this.contentContainer.addChild(this.markdownBlock(block));
    }
  }

  /** "thinking": dim italic, no gutter; any other kind: assistant text. */
  private markdownBlock(block: ViewBlock): Component {
    const isThinking = block.kind === "thinking";
    const markdown = new Markdown(
      block.text,
      this.outputPad,
      0,
      this.markdownTheme,
      isThinking
        ? {
            color: (text: string) => theme.fg("thinkingText", text),
            italic: true,
          }
        : undefined,
    );
    return withClaudeLayout(markdown, !isThinking);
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
        this.addTextRendering(
          markdownTextView.render(content.text.trim(), level, ONE_LINE_SCAN),
        );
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
            thinkingView.render(
              thinkingBlocks.join("\n\n"),
              thinkingLevel,
              ONE_LINE_SCAN,
            ),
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

/**
 * claude's markdown layout: a 2-column left gutter and NO right margin,
 * where pi's Markdown reserves paddingX on both sides. Rendering 2 wider
 * and stripping the trailing pad (always plain spaces appended after the
 * styled content) wraps content at claude's width while keeping visible
 * width ≤ width. With `gutter`, `● ` overlays the first line's two literal
 * padding spaces (outputPad = 2).
 */
function withClaudeLayout(markdown: Markdown, gutter: boolean): Component {
  return {
    render(width: number): string[] {
      const lines = markdown
        .render(width + 2)
        .map((line) => line.replace(/ +$/u, ""));
      if (gutter && lines.length > 0) {
        lines[0] = `${ANSI_STYLE.white(ASSISTANT_GLYPH)} ${lines[0]!.slice(2)}`;
      }
      return lines;
    },
    invalidate(): void {
      markdown.invalidate();
    },
  };
}
