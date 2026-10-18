/** The level each element renders at in `format` output. */

import type { ElementKind, ShownLevel } from "../view/element-view/index.ts";
import {
  policyLevel,
  type PresentationPolicy,
} from "../view/presentation-policy/index.ts";

/** The policy's level, with coalesced → one-line (runs are messages.ts'
 *  own decision); undefined when the element is hidden. */
export function messageLevel(
  kind: ElementKind,
  presentationPolicy: PresentationPolicy,
  // TDC: why return ShownLevel | undefined? ExpansionLevel already has "hidden". It seems like we're making the return type be ExapnsionLevel, but hiding it. Actually, I don't even understand why this function exists anymore. Why not just call policyLevel?
): ShownLevel | undefined {
  const level = policyLevel(presentationPolicy, kind);
  switch (level) {
    case "hidden":
      return undefined;
    case "coalesced":
      // TDC: WTF? Why are we converting "coalesced" into "one-line". Why not follow the policy?
      return "one-line";
    default:
      return level;
  }
}
