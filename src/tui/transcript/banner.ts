import { type Component, Text } from "@earendil-works/pi-tui";
import { theme, type ThemeColor } from "../theme.ts";

/** A transcript notice; dim unless `color` says otherwise. */
export interface Banner {
  text: string;
  color?: ThemeColor;
}

/** `banner`'s line; a standalone banner is a `spacedComponent` of it. */
export function bannerComponent({ text, color = "dim" }: Banner): Component {
  return new Text(theme.fg(color, text), 1, 0);
}
