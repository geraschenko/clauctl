/** Composing an entry's rendering from its elements' renderings. */

import type {
  ElementKind,
  ExpansionLevel,
  RenderableElement,
} from "../element-view/index.ts";

/** Each element's lines at levelOf(kind), in order (coalesced renders as
 *  one-line; hidden skipped). */
export function elementsLines(
  elements: readonly RenderableElement[],
  levelOf: (elementKind: ElementKind) => ExpansionLevel,
): string[] {
  return elements.flatMap((element) => {
    const level = levelOf(element.kind);
    if (level === "hidden") {
      return [];
    }
    const rendering = element.render(
      level === "coalesced" ? "one-line" : level,
    );
    return rendering.level === "coalesced" ? [] : rendering.lines;
  });
}
