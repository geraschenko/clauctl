import {
  type Component,
  Container,
  Markdown,
  Spacer,
} from "@earendil-works/pi-tui";
import { hintFits } from "../components/expand-hint-line.ts";
import { formatTokens } from "../../view/style/index.ts";
import { keyHint } from "../keybindings.ts";
import { getMarkdownTheme } from "../theme.ts";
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
    const container = new Container();
    container.addChild(new Spacer(1));
    container.addChild(new Markdown(text, 2, 0, getMarkdownTheme()));
    this.expandedView = container;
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
      return this.expandedView.render(width);
    }
    const hint = keyHint("app.tools.expand", "to see full summary");
    const text =
      hint === undefined || !hintFits(hint, width)
        ? "Compacted"
        : `Compacted ${hint}`;
    if (this.collapsedView === undefined || this.collapsedView.text !== text) {
      this.collapsedView = { text, banner: bannerComponent({ text }) };
    }
    return this.collapsedView.banner.render(width);
  }
}

/** "context compacted (156k → 12k tokens)". Unknown-typed so replayed
 *  entries' compactMetadata needs no narrowing at the call site; counts are
 *  omitted when the boundary does not carry them (clauctl-injected
 *  boundaries write only preTokens). */
export function compactBanner(preTokens: unknown, postTokens: unknown): string {
  if (typeof preTokens !== "number") {
    return "context compacted";
  }
  const pre = formatTokens(preTokens);
  return typeof postTokens === "number"
    ? `context compacted (${pre} → ${formatTokens(postTokens)} tokens)`
    : `context compacted (${pre} tokens)`;
}
