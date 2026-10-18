/** Composing an entry's rendering from its elements' renderings. */

import { truncateText } from "../../core/generated/text.ts";
import type {
  ElementKind,
  ExpansionLevel,
  ShownLevel,
  ViewBlock,
  ViewRendering,
} from "../element-view/index.ts";

/** One element of an entry: its kind (for levelOf) and its element view's
 *  rendering at a level. */
export interface EntryElement {
  readonly kind: ElementKind;
  readonly render: (level: ShownLevel) => ViewRendering<unknown>;
}

/** Each element at levelOf(kind) (coalesced renders as one-line; hidden
 *  skipped), its one-line and collapsed lines cut to `maxChars` (expanded
 *  and conversation lines stay whole), bodies joined. */
export function elementsBody(
  elements: readonly EntryElement[],
  levelOf: (kind: ElementKind) => ExpansionLevel,
  maxChars: number,
): Pick<ViewRendering<string>, "body" | "nextLevelShowsMore"> {
  const body: ViewBlock[] = [];
  let nextLevelShowsMore = false;
  for (const element of elements) {
    const level = levelOf(element.kind);
    if (level === "hidden") {
      continue;
    }
    const rendering = element.render(
      level === "coalesced" ? "one-line" : level,
    );
    body.push(
      ...(level === "expanded"
        ? rendering.body
        : rendering.body.map((block) => cutBlock(block, maxChars))),
    );
    nextLevelShowsMore ||= rendering.nextLevelShowsMore;
  }
  return { body, nextLevelShowsMore };
}

/** The non-empty parts joined by spaces, cut to `maxChars`. */
export function joinedHeader(
  parts: readonly string[],
  maxChars: number,
): string {
  return truncateText(parts.filter((part) => part !== "").join(" "), maxChars);
}

/** A block with each line cut to `maxChars`; a conversation block is never
 *  cut (ViewBlock.isConversation). */
function cutBlock(block: ViewBlock, maxChars: number): ViewBlock {
  return block.isConversation === true
    ? block
    : {
        ...block,
        text: block.text
          .split("\n")
          .map((line) => truncateText(line, maxChars))
          .join("\n"),
      };
}
