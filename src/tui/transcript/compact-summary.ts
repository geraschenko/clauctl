import type { Component } from "@earendil-works/pi-tui";
import { spacedBlock } from "../components/spacing.ts";
import {
  formatTokens,
  hintFits,
  MARKDOWN_THEME,
  markdownLines,
} from "../../view/style/index.ts";
import { keyHint } from "../keybindings.ts";
import type { ExpansionLevel } from "../../view/element-view/index.ts";
import { bannerComponent } from "./banner.ts";

/** A compaction summary as claude 2.1.211 shows it: a dim "Compacted
 *  (ctrl+o to see full summary)" line while collapsed, the markdown-rendered
 *  summary when expanded. */
export class CompactSummaryComponent implements Component {
  private readonly expandedView: Component;
  private expansionLevel: ExpansionLevel = "collapsed";
  /** The collapsed banner and the text it was built with. */
  private collapsedView: { text: string; banner: Component } | undefined;

  constructor(text: string) {
    this.expandedView = {
      render: (width) =>
        markdownLines(text, width, MARKDOWN_THEME, { paddingX: 2 }),
      invalidate: () => {},
    };
  }

  setExpansionLevel(level: ExpansionLevel): void {
    this.expansionLevel = level;
  }

  invalidate(): void {}

  render(width: number): string[] {
    if (this.expansionLevel === "hidden") {
      return [];
    }
    if (this.expansionLevel === "expanded") {
      return spacedBlock(this.expandedView.render(width));
    }
    const hint = keyHint("app.tools.expand", "to see full summary");
    const text =
      hint === undefined || !hintFits(hint, width)
        ? "Compacted"
        : `Compacted ${hint}`;
    if (this.collapsedView === undefined || this.collapsedView.text !== text) {
      this.collapsedView = { text, banner: bannerComponent({ text }) };
    }
    const bannerLines = this.collapsedView.banner.render(width);
    switch (this.expansionLevel) {
      case "collapsed":
        return spacedBlock(bannerLines);
      // A summary gives no clause, so coalesced shows as one-line.
      case "coalesced":
      case "one-line":
        return bannerLines;
    }
  }
}

/** "context compacted (156k → 12k tokens)"; counts are omitted when the
 *  boundary does not carry them (clauctl-injected boundaries write only
 *  preTokens). */
export function compactBanner(
  preTokens: number | undefined,
  postTokens: number | undefined,
): string {
  if (preTokens === undefined) {
    return "context compacted";
  }
  const pre = formatTokens(preTokens);
  return postTokens !== undefined
    ? `context compacted (${pre} → ${formatTokens(postTokens)} tokens)`
    : `context compacted (${pre} tokens)`;
}
