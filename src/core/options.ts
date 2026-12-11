/**
 * The four-bucket partition of the SDK `Options` type
 * (docs/specs/phase-1-lifecycle-core.md, "Options handling"), and the `claude`-flag → `Options` parser that `spawn`
 * uses — the inverse of the SDK's `initialize()` argv builder, pinned to SDK
 * 0.3.337 (read from its sdk.mjs; skills/update-claude-agent-sdk re-checks
 * it on every bump).
 *
 * OPTION_BUCKETS is exhaustive over `keyof Options` via `satisfies`, so an SDK
 * bump that adds or removes a field breaks the build until it is classified —
 * the guard against SDK drift. Do not replace PersistedOptions with a hand-written
 * interface (that rots silently).
 */

import { readFileSync } from "node:fs";
import {
  filterEscalatingDefaultMode,
  resolveSettings,
  type EffortLevel,
  type McpServerConfig,
  type Options,
  type PermissionMode,
  type ThinkingConfig,
} from "@anthropic-ai/claude-agent-sdk";
import { oneOf, UsageError } from "./generated/util.ts";

export type OptionBucket = "persist" | "code" | "invariant" | "respawn";

export const OPTION_BUCKETS = {
  // Bucket 1 — persist: round-tripped in agent.json; the serializable config.
  // (mcpServers: serializable entries only — in-process SdkMcpServer entries
  // are live code and must never reach agent.json.)
  model: "persist",
  fallbackModel: "persist",
  permissionMode: "persist",
  allowedTools: "persist",
  disallowedTools: "persist",
  tools: "persist",
  toolAliases: "persist",
  agent: "persist",
  agents: "persist",
  cwd: "persist",
  additionalDirectories: "persist",
  projectConfigRoot: "persist",
  // No `claude` flag carries it (an SDK stdin-side behavior), so no spawn
  // flag sets it yet.
  verbatimPrompts: "persist",
  env: "persist",
  extraArgs: "persist",
  betas: "persist",
  enableFileCheckpointing: "persist",
  toolConfig: "persist",
  thinking: "persist",
  effort: "persist",
  maxThinkingTokens: "persist",
  maxTurns: "persist",
  maxBudgetUsd: "persist",
  taskBudget: "persist",
  mcpServers: "persist",
  planModeInstructions: "persist",
  plugins: "persist",
  promptSuggestions: "persist",
  agentProgressSummaries: "persist",
  sandbox: "persist",
  settings: "persist",
  managedSettings: "persist",
  settingSources: "persist",
  skills: "persist",
  strictMcpConfig: "persist",
  allowDangerouslySkipPermissions: "persist",
  systemPrompt: "persist",
  title: "persist",

  // Bucket 2 — code: live values re-supplied by clauctl every (re)spawn.
  abortController: "code",
  canUseTool: "code",
  hooks: "code",
  onElicitation: "code",
  onUserDialog: "code",
  sessionStore: "code",
  sessionStoreFlush: "code",
  stderr: "code",
  spawnClaudeCodeProcess: "code",

  // Bucket 3 — invariant: clauctl owns these; not user-tunable (see
  // invariantOptions and REJECTED_FLAGS below). Client-capability
  // declarations (what the controlling TUI can render or afford) always
  // belong here: persisting one would let a spawn flag promise an affordance
  // the TUI does not have.
  persistSession: "invariant",
  outputFormat: "invariant",
  includePartialMessages: "invariant",
  includeHookEvents: "invariant",
  forwardSubagentText: "invariant",
  pathToClaudeCodeExecutable: "invariant",
  executable: "invariant",
  executableArgs: "invariant",
  loadTimeoutMs: "invariant",
  debug: "invariant",
  debugFile: "invariant",
  permissionPromptToolName: "invariant",
  // Client-capability declaration of who answers permission prompts: 'none'
  // until the TUI can answer them, then 'host' (see invariantOptions).
  permissionPrompts: "invariant",
  // How the plugin list reaches the CLI process (argv vs the initialize
  // request); no session-observable effect, so the SDK default stands.
  pluginDelivery: "invariant",
  // How serializable mcpServers reach the CLI process: 'initialize' keeps
  // their env and headers (credentials, often) off the argv, which other
  // users of the machine can read (see invariantOptions).
  mcpServersDelivery: "invariant",
  // Stays unset (fail-closed: dialog-gated CLI flows degrade to their
  // no-dialog behavior) until the TUI has an onUserDialog renderer, then
  // declares exactly the kinds it renders.
  supportedDialogKinds: "invariant",
  // Client-capability declaration: declaring it makes interrupts spare
  // running background tasks, which is only safe once the TUI can see and
  // stop them individually (docs/follow-ups/subagent-activity.md). Stays unset
  // (fail-closed: interrupt kills all background tasks) until then.
  perTaskStopAffordance: "invariant",
  // Stays unset: it validates resumeSessionAt truncations, which clauctl
  // never issues (rewinds write boundaries).
  resumeDropsTurn: "invariant",

  // Bucket 4 — respawn: session identity, set by clauctl per (re)spawn.
  resume: "respawn",
  continue: "respawn",
  forkSession: "respawn",
  resumeSessionAt: "respawn",
  sessionId: "respawn",
} as const satisfies Record<keyof Options, OptionBucket>;

export type PersistedOptionKey = {
  [K in keyof Options]-?: (typeof OPTION_BUCKETS)[K] extends "persist"
    ? K
    : never;
}[keyof Options];

export type PersistedOptions = Pick<Options, PersistedOptionKey>;

/**
 * The invariant-bucket values the daemon applies on every (re)spawn
 * (`persistSession: true` because respawn resumes from the session
 * transcript, plus stream-shape invariants). `permissionPromptToolName` stays unset (the SDK
 * throws if both it and canUseTool are set); the executable trio and
 * loadTimeoutMs stay unset (SDK-bundled binary, default runtime); debug is
 * left to the SDK's own default (it self-selects a debug file).
 */
export function invariantOptions(): Pick<
  Options,
  | "persistSession"
  | "includePartialMessages"
  | "includeHookEvents"
  | "forwardSubagentText"
  | "permissionPrompts"
  | "mcpServersDelivery"
> {
  return {
    persistSession: true,
    includePartialMessages: true,
    includeHookEvents: true,
    // Requires the bundled CLI, which clauctl always runs.
    mcpServersDelivery: "initialize",
    // The daemon answers asks through canUseTool (permission broker); mode,
    // rules and hooks still decide first, and only a residual ask prompts.
    permissionPrompts: "host",
    // The augmented stream is the full observable record: the
    // TUI renders subagent activity nested under its Task/Agent tool, which
    // only exists on the stream when subagent text is forwarded.
    forwardSubagentText: true,
  };
}

/**
 * The model, permission mode, and effort level the settings cascade would
 * give a `query()` run with these persisted options — the settings tier of
 * the AgentState seed's "what will the NEXT query use" precedence
 * (PersistedOptions win over this; the daemon applies the fallbacks). Known
 * fidelity gaps, accepted: the `Options.settings` flag tier has no
 * resolveSettings input; the policy-tier policyHelper subprocess is not
 * executed; the model may be an alias the CLI would still resolve.
 */
export async function settingsSeed(
  persisted: PersistedOptions,
  cwd: string,
): Promise<{
  model?: string;
  permissionMode?: PermissionMode;
  effortLevel?: EffortLevel;
}> {
  const resolved = await resolveSettings({
    cwd,
    ...(persisted.settingSources !== undefined && {
      settingSources: persisted.settingSources,
    }),
    ...(persisted.managedSettings !== undefined && {
      managedSettings: persisted.managedSettings,
    }),
  });
  const model = resolved.effective.model;
  // The CLI's trust filter: escalating defaultModes from repo-committed
  // files are not honored, so they must not be predicted either.
  const permissionMode =
    filterEscalatingDefaultMode(resolved).permissions?.defaultMode;
  const effortLevel = resolved.effective.effortLevel;
  return {
    ...(model !== undefined && { model }),
    ...(permissionMode !== undefined && { permissionMode }),
    ...(effortLevel !== undefined && { effortLevel }),
  };
}

/** parseClaudeFlags result; `spawn` folds it into the SpawnOptions handoff. */
export interface ParsedClaudeFlags {
  persistedOptions: PersistedOptions;
  /** Initial-spawn session wrap (`--resume <session-id>`), an exception to the
   *  respawn bucket. */
  resume?: string;
}

/**
 * claude flags that clauctl owns (bucket 3 / stream-shape invariants) or that
 * would fork session identity; `spawn` rejects them rather than silently
 * overriding the daemon's values.
 */
const REJECTED_FLAGS = new Set([
  "--output-format",
  "--input-format",
  "--verbose",
  "--include-partial-messages",
  "--include-hook-events",
  "--forward-subagent-text",
  "--no-session-persistence",
  "--debug",
  "--debug-file",
  "--debug-to-stderr",
  "--permission-prompt-tool",
  "--permission-prompts",
  "--continue",
  "--fork-session",
  "--resume-session-at",
  "--resume-drops-turn",
  "--session-id",
  "--print",
  "-p",
]);

const PERMISSION_MODES = [
  "default",
  "acceptEdits",
  "bypassPermissions",
  "plan",
  "dontAsk",
  "auto",
] as const;

const EFFORT_LEVELS = [
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const satisfies readonly EffortLevel[];

const THINKING_DISPLAYS = ["summarized", "omitted"] as const;

/**
 * The claude CLI's `--mcp-config` value: inline JSON or a file path.
 */
function parseMcpConfig(value: string): Record<string, McpServerConfig> {
  return mcpServersFromJson(
    value.trimStart().startsWith("{") ? value : readFileSync(value, "utf8"),
    "--mcp-config",
  );
}

/**
 * MCP servers from config JSON. The SDK wraps the servers as
 * `{"mcpServers": {...}}` when emitting `--mcp-config`; both the wrapped
 * and bare forms are accepted. `what` names the flag/argument in errors.
 */
export function mcpServersFromJson(
  json: string,
  what: string,
): Record<string, McpServerConfig> {
  // TDC: "parsed" and "wrapped" are bad names. Let's fix them please. See the naming guidelines. If there are any other nearby past participles or adjective variable names, let's fix those too.
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (error) {
    throw new UsageError(`${what} is not valid JSON: ${String(error)}`);
  }
  if (typeof parsed !== "object" || parsed === null) {
    throw new UsageError(`${what} must be a JSON object`);
  }
  const wrapped = (parsed as { mcpServers?: unknown }).mcpServers;
  const servers = wrapped ?? parsed;
  if (typeof servers !== "object" || servers === null) {
    throw new UsageError(`${what} .mcpServers must be a JSON object`);
  }
  return servers as Record<string, McpServerConfig>;
}

function parsePositiveNumber(flag: string, value: string): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new UsageError(
      `${flag} expects a non-negative number, got '${value}'`,
    );
  }
  return parsed;
}

/**
 * The SDK reads `snapshot` only off the object `systemPrompt` shapes (a
 * bare string follows the default), so attaching `--system-prompt-snapshot`
 * promotes the current value to the shape that carries it (the bare
 * `claude_code` preset when no prompt flag was given).
 */
function withSystemPromptSnapshot(
  current: Options["systemPrompt"],
  snapshot: boolean,
): Options["systemPrompt"] {
  if (current === undefined) {
    return { type: "preset", preset: "claude_code", snapshot };
  }
  if (typeof current === "string" || Array.isArray(current)) {
    return { type: "custom", prompt: current, snapshot };
  }
  return { ...current, snapshot };
}

/** Split "a,b,c"; the SDK joins list flags with commas, this is the inverse. */
function splitCommaList(value: string): string[] {
  return value === "" ? [] : value.split(",");
}

/**
 * Parse `claude`-style flags into the persist-bucket options `spawn` persists (plus
 * the initial-spawn `resume` wrap). Modeled/merged fields get their first-class
 * `Options` field; any other `--flag [value]` falls through to the `extraArgs`
 * tail, forwarded verbatim (a following token is its value unless it looks
 * like another flag). Rejected flags are the ones clauctl owns.
 */
export function parseClaudeFlags(args: readonly string[]): ParsedClaudeFlags {
  const options: PersistedOptions = {};
  let resume: string | undefined;
  const extraArgs: Record<string, string | null> = {};
  const addDirs: string[] = [];
  // Folded into systemPrompt after the loop: it must compose with a
  // --system-prompt/--append-system-prompt given in either order.
  let systemPromptSnapshot: boolean | undefined;

  let index = 0;
  // Set when the current token used `--flag=value` syntax.
  let inlineValue: string | undefined;
  const next = (flag: string): string => {
    if (inlineValue !== undefined) {
      const value = inlineValue;
      inlineValue = undefined;
      return value;
    }
    const value = args[index++];
    if (value === undefined) {
      throw new UsageError(`${flag} expects a value`);
    }
    return value;
  };

  const setThinking = (patch: Partial<ThinkingConfig>): void => {
    options.thinking = {
      type: "adaptive",
      ...options.thinking,
      ...patch,
    } as ThinkingConfig;
  };

  while (index < args.length) {
    const token = args[index++]!;
    if (!token.startsWith("-")) {
      throw new UsageError(
        `unexpected positional argument '${token}' in claude flags`,
      );
    }
    const equalsIndex = token.indexOf("=");
    const flag = equalsIndex === -1 ? token : token.slice(0, equalsIndex);
    inlineValue = equalsIndex === -1 ? undefined : token.slice(equalsIndex + 1);

    if (REJECTED_FLAGS.has(flag)) {
      throw new UsageError(
        `${flag} is owned by clauctl and cannot be set at spawn`,
      );
    }

    switch (flag) {
      case "--model":
        options.model = next(flag);
        break;
      case "--fallback-model":
        options.fallbackModel = next(flag);
        break;
      case "--permission-mode":
        options.permissionMode = oneOf(
          next(flag),
          PERMISSION_MODES,
          flag,
        ) as PermissionMode;
        break;
      case "--allow-dangerously-skip-permissions":
      case "--dangerously-skip-permissions":
        options.allowDangerouslySkipPermissions = true;
        break;
      case "--allowedTools":
      case "--allowed-tools":
        options.allowedTools = splitCommaList(next(flag));
        break;
      case "--disallowedTools":
      case "--disallowed-tools":
        options.disallowedTools = splitCommaList(next(flag));
        break;
      case "--tools":
        options.tools = splitCommaList(next(flag));
        break;
      case "--agent":
        options.agent = next(flag);
        break;
      case "--add-dir":
        addDirs.push(next(flag));
        break;
      case "--project-config-root":
        options.projectConfigRoot = next(flag);
        break;
      case "--betas":
        options.betas = splitCommaList(next(flag)) as Options["betas"];
        break;
      case "--max-turns":
        options.maxTurns = parsePositiveNumber(flag, next(flag));
        break;
      case "--max-budget-usd":
        options.maxBudgetUsd = parsePositiveNumber(flag, next(flag));
        break;
      case "--task-budget":
        options.taskBudget = { total: parsePositiveNumber(flag, next(flag)) };
        break;
      case "--effort":
        options.effort = oneOf(next(flag), EFFORT_LEVELS, flag);
        break;
      case "--thinking": {
        const kind = oneOf(next(flag), ["adaptive", "disabled"] as const, flag);
        setThinking({ type: kind });
        break;
      }
      case "--max-thinking-tokens":
        setThinking({
          type: "enabled",
          budgetTokens: parsePositiveNumber(flag, next(flag)),
        });
        break;
      case "--thinking-display":
        setThinking({ display: oneOf(next(flag), THINKING_DISPLAYS, flag) });
        break;
      case "--mcp-config":
        options.mcpServers = {
          ...options.mcpServers,
          ...parseMcpConfig(next(flag)),
        };
        break;
      case "--setting-sources":
        options.settingSources = splitCommaList(
          next(flag),
        ) as Options["settingSources"];
        break;
      case "--settings":
        // Path string or inline JSON; Options.settings accepts the string form
        // directly, so store it as given.
        options.settings = next(flag);
        break;
      case "--strict-mcp-config":
        options.strictMcpConfig = true;
        break;
      case "--system-prompt":
        options.systemPrompt = next(flag);
        break;
      case "--append-system-prompt":
        options.systemPrompt = {
          type: "preset",
          preset: "claude_code",
          append: next(flag),
        };
        break;
      case "--system-prompt-snapshot":
        systemPromptSnapshot =
          oneOf(next(flag), ["on", "off"] as const, flag) === "on";
        break;
      case "--resume":
        resume = next(flag);
        break;
      default: {
        // Unmodeled flag → extraArgs tail, forwarded verbatim. Repeats cannot
        // be represented (unique keys), so they are an error, not a silent drop.
        const key = flag.replace(/^--?/, "");
        if (key in extraArgs) {
          throw new UsageError(
            `${flag} given more than once; repeatable flags need first-class support`,
          );
        }
        if (inlineValue !== undefined) {
          extraArgs[key] = next(flag);
          break;
        }
        const value = args[index];
        if (value !== undefined && !value.startsWith("-")) {
          extraArgs[key] = value;
          index += 1;
        } else {
          extraArgs[key] = null;
        }
      }
    }
  }

  if (addDirs.length > 0) {
    options.additionalDirectories = addDirs;
  }
  if (systemPromptSnapshot !== undefined) {
    options.systemPrompt = withSystemPromptSnapshot(
      options.systemPrompt,
      systemPromptSnapshot,
    );
  }
  if (Object.keys(extraArgs).length > 0) {
    options.extraArgs = extraArgs;
  }
  return { persistedOptions: options, ...(resume !== undefined && { resume }) };
}
