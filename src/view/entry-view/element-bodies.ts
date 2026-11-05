/** Composing an entry's rendering from its elements' renderings. */

import { truncateText } from "../../core/generated/text.ts";
import type {
  ElementKind,
  ExpansionLevel,
  RenderableElement,
  ViewBlock,
} from "../element-view/index.ts";
import type { EntryRendering } from "./entry-view.ts";

/** Each element at levelOf(kind) (coalesced renders as one-line; hidden
 *  skipped), its one-line and collapsed lines cut to `maxChars` (expanded
 *  and conversation lines stay whole), bodies joined. */
export function elementsBody(
  elements: readonly RenderableElement[],
  levelOf: (elementKind: ElementKind) => ExpansionLevel,
  maxChars: number,
): Pick<EntryRendering, "body" | "nextLevelShowsMore"> {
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
    if (rendering.level === "coalesced") {
      continue;
    }
    if (rendering.level !== "one-line") {
      body.push(
        ...(rendering.level === "expanded"
          ? rendering.body
          : rendering.body.map((block) => cutBlock(block, maxChars))),
      );
    }
    nextLevelShowsMore ||=
      rendering.level !== "expanded" && rendering.nextLevelShowsMore;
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
