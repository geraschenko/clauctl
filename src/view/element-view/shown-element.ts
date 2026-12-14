/** Elements at the level they show at, decided before rendering
 *  (show-at-level.ts). */

import type { HookOutput } from "../../core/session/hook-output.ts";
import type { Element, ToolElement } from "../element/index.ts";
import type { CoalescedClause } from "./coalesced-clause.ts";
import type { LinesLevel } from "./expansion-level.ts";

/** An element at the level it shows at; at coalesced with its clause, so
 *  no sink asks a view for a clause it might lack. */
export type ShownElement =
  | {
      readonly element: Element;
      readonly level: "coalesced";
      readonly clause: CoalescedClause;
    }
  | {
      readonly element: Exclude<Element, ToolElement>;
      readonly level: LinesLevel;
    }
  | {
      readonly element: ToolElement;
      readonly level: LinesLevel;
      readonly hookOutputs: readonly ShownHookOutput[];
    };

/** A shown element at coalesced: its element with its clause. */
export type CoalescedShownElement = Extract<
  ShownElement,
  { readonly level: "coalesced" }
>;

/** A shown element at a lines level: what `elementView.render` takes. */
export type LinesShownElement = Extract<
  ShownElement,
  { readonly level: LinesLevel }
>;

/** An attached hook output at its level; an output whose level is
 *  coalesced shows at one-line (no run to join under a tool), a hidden
 *  one is dropped. */
export interface ShownHookOutput {
  readonly hookOutput: HookOutput;
  readonly level: LinesLevel;
}
