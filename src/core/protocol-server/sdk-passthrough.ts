/**
 * The daemon side of the SDK passthrough: the mapping from wire-level control
 * requests to `Query` method calls, plus how each mutation is merged into the
 * persisted spawn options so a respawn resumes in the current state.
 * Everything that must change when the SDK's `Query` control interface changes
 * is confined to three files — protocol/messages.ts (wire types and their type
 * guards), this file (daemon dispatch), and sdk-commands.ts (CLI) — so
 * daemon.ts and the state machines never name individual Query methods.
 */

import { readFile } from "node:fs/promises";
import type { Options, Query, Settings } from "@anthropic-ai/claude-agent-sdk";
import type {
  FlagSettings,
  SdkControlMutation,
  SdkControlRead,
} from "../protocol/index.ts";

const EFFORT_LEVELS: ReadonlySet<string> = new Set([
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
]);

/** What applying a mutation produced: the method's result (undefined for
 *  void methods), and the mutation as the CLI applied it, which is what
 *  observers fold and persistedOptionsAfter records. */
export interface MutationOutcome {
  response: unknown;
  appliedMutation: SdkControlMutation;
}

/** Applies a mutation to the live Query. */
export async function applyMutation(
  query: Query,
  mutation: SdkControlMutation,
): Promise<MutationOutcome> {
  if (mutation.type === "set-permission-mode") {
    // The CLI answers with the mode in effect, which can differ from the
    // one asked for; the SDK's doc says to record it, not the argument.
    const response = await query.setPermissionMode(mutation.mode);
    return {
      response,
      appliedMutation: { ...mutation, mode: response?.mode ?? mutation.mode },
    };
  }
  return {
    response: await queryResponse(query, mutation),
    appliedMutation: mutation,
  };
}

/** The response of a mutation the CLI applies exactly as asked. */
async function queryResponse(
  query: Query,
  mutation: Exclude<SdkControlMutation, { type: "set-permission-mode" }>,
): Promise<unknown> {
  switch (mutation.type) {
    case "set-mcp-permission-mode-override":
      return await query.setMcpPermissionModeOverride(
        mutation.serverName,
        mutation.mode,
      );
    case "set-model":
      return await query.setModel(mutation.model);
    case "set-max-thinking-tokens":
      // Deprecated SDK-side, but kept: the only runtime thinking control
      // (the `thinking` option is spawn-time only).
      return await query.setMaxThinkingTokens(
        mutation.maxThinkingTokens,
        mutation.thinkingDisplay,
      );
    case "apply-flag-settings": {
      // The CLI runtime accepts anything here and silently drops unknown
      // levels into the settings cascade, so the daemon is the backstop for
      // every socket client (the TUI additionally validates per-model before
      // sending). The throw rejects the request before the SDK call; the
      // request handler emits controlApplied and persists only after a
      // successful apply, so the fold never sees garbage. Only effortLevel
      // is validated — the one key FlagSettings widens beyond the SDK type.
      const { effortLevel } = mutation.settings;
      if (
        effortLevel !== undefined &&
        effortLevel !== null &&
        !EFFORT_LEVELS.has(effortLevel)
      ) {
        throw new Error(
          `invalid effortLevel ${JSON.stringify(effortLevel)}; valid: ${[...EFFORT_LEVELS].join(", ")}`,
        );
      }
      // FlagSettings widens effortLevel to include "max", which the SDK's
      // parameter type omits but the runtime accepts (see FlagSettings).
      return await query.applyFlagSettings(
        mutation.settings as Parameters<Query["applyFlagSettings"]>[0],
      );
    }
    case "update-settings":
      // The SDK enforces its own key allowlist and transport gate; the daemon
      // forwards the request and lets that rejection propagate.
      return await query.updateSettings(mutation.source, mutation.settings);
    case "set-mcp-servers":
      return await query.setMcpServers(mutation.servers);
    case "toggle-mcp-server":
      return await query.toggleMcpServer(mutation.serverName, mutation.enabled);
    case "reconnect-mcp-server":
      return await query.reconnectMcpServer(mutation.serverName);
    case "stop-task":
      return await query.stopTask(mutation.taskId);
    case "background-tasks":
      return await query.backgroundTasks(mutation.toolUseId);
    case "rewind-files":
      return await query.rewindFiles(mutation.userMessageId, {
        ...(mutation.dryRun !== undefined && { dryRun: mutation.dryRun }),
      });
    case "seed-read-state":
      return await query.seedReadState(mutation.path, mutation.mtime);
    case "reload-plugins":
      return await query.reloadPlugins({
        ...(mutation.holdOnCacheImpact !== undefined && {
          holdOnCacheImpact: mutation.holdOnCacheImpact,
        }),
        ...(mutation.addPlugins !== undefined && {
          addPlugins: mutation.addPlugins,
        }),
        ...(mutation.refuseIfBusy !== undefined && {
          refuseIfBusy: mutation.refuseIfBusy,
        }),
      });
    case "reload-skills":
      return await query.reloadSkills();
    case "reload-output-styles":
      return await query.reloadOutputStyles();
  }
}

/**
 * The persisted options after `mutation` (as applied: see MutationOutcome),
 * or undefined when the mutation has no `Options` equivalent. Merging each
 * mutation into agent.json as it happens lets a respawn come up in the
 * current state rather than the spawn defaults; the applied mutation is the
 * record, and the session is never read back. Merge map:
 * docs/specs/lifecycle-and-sdk-commands.md, "Runtime control → Options field
 * merge map".
 */
export async function persistedOptionsAfter(
  mutation: SdkControlMutation,
  current: Options,
): Promise<Options | undefined> {
  switch (mutation.type) {
    case "set-model": {
      const next: Options = { ...current };
      next.model = mutation.model;
      return next;
    }
    case "set-permission-mode": {
      const next: Options = { ...current };
      next.permissionMode = mutation.mode;
      if (mutation.mode === "bypassPermissions") {
        // Entering bypass requires the spawn-time dangerous-skip flag; a
        // session that entered it once keeps the capability across respawn.
        next.allowDangerouslySkipPermissions = true;
      }
      return next;
    }
    case "set-max-thinking-tokens": {
      // thinkingDisplay has no Options home; accepted as lost across respawn.
      const next: Options = { ...current };
      if (mutation.maxThinkingTokens === null) {
        delete next.maxThinkingTokens;
      } else {
        next.maxThinkingTokens = mutation.maxThinkingTokens;
      }
      return next;
    }
    case "apply-flag-settings":
      return {
        ...current,
        settings: await mergeFlagSettings(current.settings, mutation.settings),
      };
    case "set-mcp-servers":
      // All entries arrived over JSON, so all are serializable by
      // construction (in-process SdkMcpServer entries cannot reach here).
      return { ...current, mcpServers: mutation.servers };
    case "update-settings":
      // The settings file it writes is the record: the CLI reads it back
      // through the settings cascade on every respawn.
      return undefined;
    case "reload-plugins":
      // Added plugins join the launch set. A held reload persists them too:
      // a respawn starts a new prompt cache, so the hold no longer applies.
      return mutation.addPlugins === undefined
        ? undefined
        : {
            ...current,
            plugins: [...(current.plugins ?? []), ...mutation.addPlugins],
          };
    case "set-mcp-permission-mode-override":
    case "toggle-mcp-server":
    case "reconnect-mcp-server":
    case "stop-task":
    case "background-tasks":
    case "rewind-files":
    case "seed-read-state":
    case "reload-skills":
    case "reload-output-styles":
      return undefined;
  }
}

/** Runs a read against the live Query; the return value is the response data. */
export async function runRead(
  query: Query,
  read: SdkControlRead,
): Promise<unknown> {
  switch (read.type) {
    case "initialization-result":
      return await query.initializationResult();
    case "supported-commands":
      return await query.supportedCommands();
    case "supported-models":
      return await query.supportedModels();
    case "supported-agents":
      return await query.supportedAgents();
    case "mcp-server-status":
      return await query.mcpServerStatus();
    case "get-context-usage":
      return await query.getContextUsage({
        ...(read.detail !== undefined && { detail: read.detail }),
      });
    case "usage":
      // Stable alias for the experimental method; rename here when the SDK
      // stabilizes it.
      return await query.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET(
        {
          ...(read.skipBehaviors !== undefined && {
            skipBehaviors: read.skipBehaviors,
          }),
        },
      );
    case "account-info":
      return await query.accountInfo();
    case "read-file":
      return await query.readFile(read.path, {
        ...(read.maxBytes !== undefined && { maxBytes: read.maxBytes }),
        ...(read.encoding !== undefined && { encoding: read.encoding }),
      });
    case "read-mcp-resource":
      return await query.readMcpResource(read.serverName, read.uri);
    // Coverage invariant (sdk-commands.test.ts): between applyMutation and runRead,
    // every Query method is reachable except close (the daemon's teardown owns
    // the connection lifecycle), streamInput (the daemon's TurnQueue IS the
    // input stream), and reinitialize (a transport-gap recovery tool for
    // ring-buffer clients; the daemon never has a transport gap with its own
    // SDK).
  }
}

/**
 * Cumulative shallow-merge for apply-flag-settings: `null` clears a
 * key, everything else replaces it. If the persisted settings is a path string
 * (spawned via `--settings <file>`), the first apply reads and parses that
 * file, then merges; from then on the merged object is what persists.
 */
async function mergeFlagSettings(
  current: Options["settings"],
  applied: FlagSettings,
): Promise<Settings> {
  const base: Record<string, unknown> =
    typeof current === "string"
      ? (JSON.parse(await readFile(current, "utf8")) as Record<string, unknown>)
      : { ...current };
  for (const [key, value] of Object.entries(applied)) {
    if (value === null) {
      delete base[key];
    } else if (value !== undefined) {
      base[key] = value;
    }
  }
  return base as Settings;
}
