/**
 * Ours, claude-inspired: a two-line footer
 * rendered straight from the folded AgentState plus the FooterDataProvider port
 * —
 *
 *   ~/repo (main)
 *   ⏸ manual   context 86k • cache 97%|92% 43min • $1.23 • claude-opus-4-8 • high
 *
 * Line 1 is the ~-abbreviated cwd with the current git branch. Line 2 shows the
 * permission mode with claude 2.1.211's per-mode glyphs and colors (labels are
 * our own; see MODE_INDICATORS), and
 * right-aligns the live subagent count (only while there is one) •
 * context tokens • cache share of the last request|of the
 * session, then how long the cache is expected to live • session cost •
 * model • effort level. The context has no
 * percentage: the share of the window says little without the user's
 * autocompact threshold, which we do not know. Display conventions (the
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
  getLastUsage,
  liveTasks,
  getCacheExpiryEstimateMs,
  getSessionTotals,
} from "../../core/agent-state/index.ts";
import type { AgentState, SessionTotals } from "../../core/protocol/index.ts";
import { ANSI_STYLE, formatTokens, formatUsd } from "../../view/style/index.ts";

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

/** A request whose cache share is below this is shown as a cache miss. */
const CACHE_MISS_THRESHOLD = 0.5;

const MINUTE_MS = 60_000;

/** Mode indicators with claude's glyphs and colors but our own shortened
 *  labels — a deliberate branding divergence (Agent SDK guidelines: no
 *  verbatim Claude Code visual elements). */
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

/** How much of the session's input the prompt cache served, over every
 *  model the totals name; undefined when they count no input. */
function sessionCacheShare(totals: SessionTotals): number | undefined {
  let cacheReadTokens = 0;
  let inputTokens = 0;
  for (const modelTotals of Object.values(totals.modelTotals)) {
    cacheReadTokens += modelTotals.cacheReadInputTokens;
    inputTokens +=
      modelTotals.inputTokens +
      modelTotals.cacheReadInputTokens +
      modelTotals.cacheCreationInputTokens;
  }
  return inputTokens === 0 ? undefined : cacheReadTokens / inputTokens;
}

/** What the footer shows for a cache expected to expire at
 *  `cacheExpiryEstimateMs`: whole minutes left, rounded down (`43min`,
 *  `0min` in the last minute), or `expired`. */
function cacheTimeLeft(cacheExpiryEstimateMs: number, nowMs: number): string {
  const msLeft = cacheExpiryEstimateMs - nowMs;
  return msLeft <= 0 ? "expired" : `${Math.floor(msLeft / MINUTE_MS)}min`;
}

/** Ms from `nowMs` until `cacheTimeLeft` next reads differently;
 *  undefined once it reads `expired`. */
export function msUntilCacheTimeChanges(
  cacheExpiryEstimateMs: number,
  nowMs: number,
): number | undefined {
  const msLeft = cacheExpiryEstimateMs - nowMs;
  if (msLeft <= 0) return undefined;
  // `k` whole minutes left read as `k`min down to exactly `k` minutes,
  // so the reading changes one ms past that; `0min` changes at expiry.
  return msLeft < MINUTE_MS ? msLeft : (msLeft % MINUTE_MS) + 1;
}

/** Claude's footer palette for the permission-mode indicators (256-color
 *  foreground). */
function sgr256(color: number): (text: string) => string {
  return (text) => `\x1b[38;5;${color}m${text}\x1b[39m`;
}

export class FooterComponent implements Component {
  private readonly dataProvider: ReadonlyFooterDataProvider | undefined;
  private readonly nowMs: () => number;
  private state: AgentState = initialAgentState();

  /** `nowMs` is the clock the cache time is measured against. */
  constructor(
    dataProvider: ReadonlyFooterDataProvider | undefined,
    nowMs: () => number,
  ) {
    this.dataProvider = dataProvider;
    this.nowMs = nowMs;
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
    // The live task count comes and goes, so it sits leftmost: the parts
    // to its right, which are always there, keep their columns.
    const liveTaskCount = liveTasks(this.state).length;
    if (liveTaskCount > 0) {
      rightParts.push(
        ANSI_STYLE.grey(
          `${liveTaskCount} subagent${liveTaskCount === 1 ? "" : "s"}`,
        ),
      );
    }
    const usage = getLastUsage(this.state);
    const totals = getSessionTotals(this.state);
    if (usage !== undefined) {
      const tokens =
        usage.input_tokens +
        usage.cache_read_input_tokens +
        usage.cache_creation_input_tokens;
      rightParts.push(ANSI_STYLE.grey(`context ${formatTokens(tokens)}`));
      // How much of the last request's input the prompt cache served.
      // Under half is marked as a miss, the costly case: a request that
      // lost the conversation's cache still reads the system prompt's, so
      // a miss is rarely 0%. The session's share follows after a `|`,
      // once its totals count any input. The cache time comes last
      // (docs/specs/cache-timer.md).
      if (tokens > 0) {
        const cacheShare = usage.cache_read_input_tokens / tokens;
        const cachePart = `cache ${Math.round(cacheShare * 100)}%`;
        const sessionShare =
          totals === undefined ? undefined : sessionCacheShare(totals);
        const cacheExpiryEstimateMs = getCacheExpiryEstimateMs(this.state);
        rightParts.push(
          (cacheShare < CACHE_MISS_THRESHOLD
            ? ANSI_STYLE.warning(cachePart)
            : ANSI_STYLE.grey(cachePart)) +
            (sessionShare === undefined
              ? ""
              : ANSI_STYLE.grey(`|${Math.round(sessionShare * 100)}%`)) +
            (cacheExpiryEstimateMs === undefined
              ? ""
              : ANSI_STYLE.grey(
                  ` ${cacheTimeLeft(cacheExpiryEstimateMs, this.nowMs())}`,
                )),
        );
      }
    }
    // What the session has cost so far, as the CLI estimates it.
    if (totals !== undefined) {
      rightParts.push(ANSI_STYLE.grey(formatUsd(totals.totalCostUsd)));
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
