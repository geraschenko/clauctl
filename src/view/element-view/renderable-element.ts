import type { ElementKind } from "./element-kind.ts";
import type { ShownLevel } from "./expansion-level.ts";
import type { ViewRendering } from "./view-rendering.ts";

/** One element of a message: its kind (for the policy lookup) and its
 *  element view's rendering at a level. Not a `…View`: it pairs an
 *  element with a rendering already bound to its input, and is no member
 *  of the view family, whose `render` takes the input. */
export interface RenderableElement {
  readonly kind: ElementKind;
  readonly render: (level: ShownLevel) => ViewRendering<unknown>;
}
