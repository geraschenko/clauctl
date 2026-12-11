/**
 * Ours, claude-inspired: a two-line footer
 * rendered straight from the folded AgentState plus the FooterDataProvider port
 * —
 *
 *   ~/repo (main)
 *   ⏸ manual                      86k (43%) • claude-opus-4-8 • high
 *
 * Line 1 is the ~-abbreviated cwd with the current git branch. Line 2 shows the
 * permission mode with claude 2.1.211's per-mode glyphs and colors (labels are
 * our own; see MODE_INDICATORS), and
 * right-aligns context usage • model • effort level. Display conventions (the
 * "? unset mode" / "unset model" fallbacks for a not-yet-observed mode/model)
 * live here, not in the event dispatch.
 */

import { isAbsolute, relative, resolve, sep } from "node:path";
import {
  type Component,
  truncateToWidth,
  visibleWidth,
} from "@earendil-works/pi-tui";
import type { ReadonlyFooterDataProvider } from "@earendil-works/pi-coding-agent";
import type { PermissionMode } from "@anthropic-ai/claude-agent-sdk";
import {
  initialAgentState,
  lastUsage,
  liveTasks,
} from "../../core/agent-state/index.ts";
import type { AgentState } from "../../core/protocol/index.ts";
import { ANSI_STYLE, formatTokens } from "../../view/style/index.ts";

/** Copied from pi's footer.ts: ~-abbreviate cwd when it is inside home. */
function formatCwdForFooter(cwd: string, home: string | undefined): string {
  if (!home) return cwd;

  const resolvedCwd = resolve(cwd);
  const resolvedHome = resolve(home);
  const relativeToHome = relative(resolvedHome, resolvedCwd);
  const isInsideHome =
    relativeToHome === "" ||
    (relativeToHome !== ".." &&
      !relativeToHome.startsWith(`..${sep}`) &&
      !isAbsolute(relativeToHome));

  if (!isInsideHome) return cwd;
  return relativeToHome === "" ? "~" : `~${sep}${relativeToHome}`;
}

/** Mode indicators with claude's glyphs and colors but our own shortened
 *  labels — a deliberate branding divergence (Agent SDK guidelines: no
 *  verbatim Claude Code visual elements). */
/** A request whose cache share is below this is shown as a cache miss. */
const CACHE_MISS_SHARE = 0.5;

const MODE_INDICATORS: Record<
  PermissionMode,
  { label: string; color: (text: string) => string }
> = {
  default: { label: "⏸ manual", color: sgr256(246) },
  acceptEdits: { label: "⏵⏵ accept edits", color: sgr256(147) },
  plan: { label: "⏸ plan", color: sgr256(73) },
  auto: { label: "⏵⏵ auto", color: sgr256(220) },
  dontAsk: { label: "⏵⏵ don't ask", color: sgr256(211) },
  bypassPermissions: { label: "⏵⏵ bypass permissions", color: sgr256(211) },
};

/** Claude's footer palette for the permission-mode indicators (256-color
 *  foreground). */
function sgr256(color: number): (text: string) => string {
  return (text) => `\x1b[38;5;${color}m${text}\x1b[39m`;
}

/** The CLI's 1M-context beta models carry a "[1m]" model-id suffix; every
 *  other (or unknown) model assumes the standard 200k window, so a
 *  percentage always shows. */
function contextWindow(model: string | undefined): number {
  return model !== undefined && model.includes("[1m]") ? 1_000_000 : 200_000;
}

export class FooterComponent implements Component {
  private readonly dataProvider: ReadonlyFooterDataProvider | undefined;
  private state: AgentState = initialAgentState();

  constructor(dataProvider: ReadonlyFooterDataProvider | undefined) {
    this.dataProvider = dataProvider;
  }

  setState(state: AgentState): void {
    this.state = state;
  }

  invalidate(): void {}

  render(width: number): string[] {
    return [this.cwdLine(width), this.statusLine(width)];
  }

  private cwdLine(width: number): string {
    let pwd =
      this.state.cwd === undefined
        ? ""
        : formatCwdForFooter(this.state.cwd, process.env.HOME);
    const branch = this.dataProvider?.getGitBranch();
    if (branch !== undefined && branch !== null) {
      pwd = `${pwd} (${branch})`;
    }
    return truncateToWidth(ANSI_STYLE.grey(pwd), width, ANSI_STYLE.grey("…"));
  }

  private statusLine(width: number): string {
    const mode =
      this.state.permissionMode === undefined
        ? { label: "? unset mode", color: ANSI_STYLE.warning }
        : MODE_INDICATORS[this.state.permissionMode];
    let left = mode.color(mode.label);
    let leftWidth = visibleWidth(left);
    if (leftWidth > width) {
      left = truncateToWidth(left, width, "…");
      leftWidth = visibleWidth(left);
    }

    // Each part is styled on its own: a part with its own colour ends by
    // resetting the foreground, which would end a grey around the whole.
    const rightParts: string[] = [];
    const usage = lastUsage(this.state);
    if (usage !== undefined) {
      const tokens =
        usage.input_tokens +
        usage.cache_read_input_tokens +
        usage.cache_creation_input_tokens;
      const percent = Math.round(
        (tokens / contextWindow(this.state.model)) * 100,
      );
      rightParts.push(ANSI_STYLE.grey(`${formatTokens(tokens)} (${percent}%)`));
      // How much of the last request's input the prompt cache served.
      // Under half is marked as a miss, the costly case: a request that
      // lost the conversation's cache still reads the system prompt's, so
      // a miss is rarely 0%.
      if (tokens > 0) {
        const cacheRead = usage.cache_read_input_tokens;
        const cacheShare = cacheRead / tokens;
        const cachePart =
          cacheRead === 0
            ? "cache ✗"
            : `cache ${Math.round(cacheShare * 100)}%`;
        rightParts.push(
          cacheShare < CACHE_MISS_SHARE
            ? ANSI_STYLE.warning(cachePart)
            : ANSI_STYLE.grey(cachePart),
        );
      }
    }
    const liveTaskCount = liveTasks(this.state).length;
    if (liveTaskCount > 0) {
      rightParts.push(
        ANSI_STYLE.grey(
          `${liveTaskCount} subagent${liveTaskCount === 1 ? "" : "s"}`,
        ),
      );
    }
    rightParts.push(ANSI_STYLE.grey(this.state.model ?? "unset model"));
    if (this.state.effortLevel !== undefined) {
      rightParts.push(ANSI_STYLE.grey(this.state.effortLevel));
    }
    const right = rightParts.join(ANSI_STYLE.grey(" • "));
    const rightWidth = visibleWidth(right);

    const minPadding = 2;
    if (leftWidth + minPadding + rightWidth <= width) {
      return left + " ".repeat(width - leftWidth - rightWidth) + right;
    }
    const availableForRight = width - leftWidth - minPadding;
    if (availableForRight > 0) {
      const truncatedRight = truncateToWidth(right, availableForRight, "");
      const padding = width - leftWidth - visibleWidth(truncatedRight);
      return left + " ".repeat(Math.max(0, padding)) + truncatedRight;
    }
    return left;
  }
}
