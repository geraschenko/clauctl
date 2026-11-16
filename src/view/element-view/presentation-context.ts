/** What element views render with besides the element and its level. */

import type { MarkdownTheme } from "@earendil-works/pi-tui";
import type { Style } from "../style/index.ts";

/** What a presentation decides about rendering besides the level. */
export interface PresentationContext {
  readonly style: Style;
  /** Columns left after the sink's gutter; views wrap or cut every line
   *  to it (below 1 counts as 1). */
  readonly width: number;
  /** Render markdown with it (the TUI); undefined prints it raw. */
  readonly markdownTheme: MarkdownTheme | undefined;
  /** OSC 8 links on a call's path (the TUI on a capable terminal). */
  readonly hyperlinks: boolean;
  /** Appended to the last line when the next level shows more or the
   *  view cut (the TUI's `ctrl+o to expand`); absent elsewhere. */
  readonly expandHint?: string;
  /** The sink draws more under the element at the next level than the
   *  element holds (a subagent's transcript under its call): the next
   *  level shows more whatever the view finds. */
  readonly sinkShowsMoreBelow?: true;
}
