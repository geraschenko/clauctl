/**
 * The tool-schemas.json format, and its assembly from the raw capture that
 * capture-addon.py writes: which copy of each tool is stored, which copies
 * are recorded as description variants, and the checks that fail the
 * capture when copies differ in a way the format cannot record.
 */

import { isDeepStrictEqual } from "node:util";
import type { PermissionMode } from "@anthropic-ai/claude-agent-sdk";

/** The permission modes the capture runs in. `auto` is the stored mode;
 *  `default` copies that differ are description variants. */
export type CapturePermissionMode = Extract<PermissionMode, "auto" | "default">;

/** The model every capture thread runs on. Tool descriptions depend on
 *  the model (Bash's auto-mode trimming, docs/derisk/tool-roster/FINDINGS.md),
 *  so the stored copies are this model's; assembleTools fails on a thread
 *  whose tool-carrying requests used another. */
export const CAPTURE_MODEL = "claude-opus-5-5";

/** The capture's threads: the main thread, or a subagent by its
 *  `subagent_type`. */
export const CAPTURE_THREADS = [
  "main",
  "general-purpose",
  "web-fetch",
] as const;
export type CaptureThread = (typeof CAPTURE_THREADS)[number];

/** One phase of the capture, marked on its requests (capture.ts's
 *  PHASE_HEADER): `auto-mode-roster` and `default-mode-roster` capture the main
 *  thread's tools, deferred ones loaded through ToolSearch; `general-purpose-agent`
 *  spawns a general-purpose subagent, for SubagentHandback;
 *  `web-fetch-agent` spawns the web-fetch agent, for WebFetch. */
export const CAPTURE_PHASES = [
  "auto-mode-roster",
  "default-mode-roster",
  "general-purpose-agent",
  "web-fetch-agent",
] as const;
export type CapturePhase = (typeof CAPTURE_PHASES)[number];

/** Each phase's permission mode. Subagent phases run in `auto`, which
 *  every non-fork subagent needs for SubagentHandback
 *  (docs/derisk/tool-roster/FINDINGS.md). */
export const PHASE_PERMISSION_MODE: Readonly<
  Record<CapturePhase, CapturePermissionMode>
> = {
  "auto-mode-roster": "auto",
  "default-mode-roster": "default",
  "general-purpose-agent": "auto",
  "web-fetch-agent": "auto",
};

/** The subagent each phase spawns, if any. */
export const PHASE_SUBAGENT: Readonly<
  Record<CapturePhase, Exclude<CaptureThread, "main"> | undefined>
> = {
  "auto-mode-roster": undefined,
  "default-mode-roster": undefined,
  "general-purpose-agent": "general-purpose",
  "web-fetch-agent": "web-fetch",
};

/** A tool definition as a /messages request carried it, without
 *  `defer_loading` (WireTool). */
interface ToolDefinition {
  name: string;
  /** Absent on server-side tools (`type: "<name>_<date>"`, e.g. advisor),
   *  whose inputs the API defines, not the CLI. */
  input_schema?: Record<string, unknown>;
  description?: string;
  [key: string]: unknown;
}

/** A tool definition as a /messages request carried it. */
type WireTool = ToolDefinition & { defer_loading?: boolean };

/** The raw JSON capture-addon.py writes. */
export interface RawCapture {
  drift_detected: boolean;
  /** One per phase and thread whose requests the proxy saw. */
  sources: RawSource[];
}

/** What one thread of one phase sent. */
export interface RawSource {
  /** The phase header's value; null on a request without it. */
  phase: string | null;
  thread: "main" | "subagent";
  /** Each tool as first sent (capture-addon.py fails on later changes). */
  tools: WireTool[];
  /** The deferred-tool roster as first sent; null when none was parsed. */
  deferred_tool_roster: string[] | null;
  /** The models of the source's requests that carried tools. */
  models: string[];
}

export interface ToolSchemas {
  /** Version of the bundled claude binary the schemas were captured from. */
  claudeVersion: string;
  /** @anthropic-ai/claude-agent-sdk version bundling that binary; what
   *  `generate.ts --check` compares against (a local file read). */
  sdkVersion: string;
  /** The model whose copies the tools are (CAPTURE_MODEL). */
  model: string;
  tools: CapturedTool[];
}

/** A tool's wire definition without `defer_loading`, as the first capture
 *  view (CAPTURE_VIEWS) carrying it sent it: the main thread's in `auto`
 *  mode, else its subagent's. Other wire keys (`eager_input_streaming`)
 *  are kept but not typed. */
export interface CapturedTool {
  name: string;
  description: string;
  /** The same in every view: the capture fails otherwise. */
  input_schema: Record<string, unknown>;
  /** The threads whose `auto`-mode requests carried the tool, in
   *  CAPTURE_THREADS order. Not part of the wire definition. A tool
   *  without `main` is subagent-only in the capture's environment
   *  (SubagentHandback, WebFetch); conditions that move a tool between
   *  threads, such as the web-fetch agent's flag, are in
   *  docs/derisk/tool-roster/FINDINGS.md. */
  capturedIn: CarryingThread[];
  /** The views whose copy has a different description, in CAPTURE_VIEWS
   *  order; absent when every copy matches. */
  descriptionVariants?: DescriptionVariant[];
}

/** A thread whose requests carried a tool, and whether they deferred it
 *  (loaded through ToolSearch) or loaded it up front. A tool a thread
 *  only listed in its deferred roster, never loading it, has no entry. */
interface CarryingThread {
  thread: CaptureThread;
  isDeferred: boolean;
}

/** A thread and permission mode whose copy of a tool describes it
 *  differently from the stored copy. */
interface DescriptionVariant extends CaptureView {
  description: string;
}

/** The copies of the tools one thread sees in one permission mode. */
interface CaptureView {
  thread: CaptureThread;
  permissionMode: CapturePermissionMode;
}

/** Every view a capture can have, in order of preference for the stored
 *  copy: `auto` first, then by thread. The capture has no `default`-mode
 *  subagent views (subagent phases run in `auto`). */
const CAPTURE_VIEWS: readonly CaptureView[] = (
  ["auto", "default"] as const
).flatMap((permissionMode) =>
  CAPTURE_THREADS.map((thread) => ({ thread, permissionMode })),
);

/** One view's copy of a tool, and the source it came from first. */
interface ToolCopy {
  definition: ToolDefinition;
  isDeferred: boolean;
  source: string;
}

/** A view's copies by tool name, and its deferred-tool roster. */
interface ViewCapture {
  tools: Map<string, ToolCopy>;
  roster: string[] | null;
}

const viewKey = ({ thread, permissionMode }: CaptureView): string =>
  `${thread}/${permissionMode}`;

const describeView = ({ thread, permissionMode }: CaptureView): string =>
  `the ${thread} thread in ${permissionMode} mode`;

function isCapturePhase(phase: string | null): phase is CapturePhase {
  return CAPTURE_PHASES.some((known) => known === phase);
}

/** The view a source's requests belong to. Throws on a request without a
 *  known phase, and on a subagent request in a phase that spawns none. */
function sourceView(source: RawSource): CaptureView {
  const { phase, thread } = source;
  if (!isCapturePhase(phase)) {
    throw new Error(`requests from an unknown capture phase: ${phase}`);
  }
  const permissionMode = PHASE_PERMISSION_MODE[phase];
  if (thread === "main") {
    return { thread: "main", permissionMode };
  }
  const subagent = PHASE_SUBAGENT[phase];
  if (subagent === undefined) {
    throw new Error(`subagent requests in phase ${phase}, which spawns none`);
  }
  return { thread: subagent, permissionMode };
}

/** The top-level keys whose values differ between two copies. */
function differingKeys(
  known: Record<string, unknown>,
  incoming: Record<string, unknown>,
): string[] {
  return [...new Set([...Object.keys(known), ...Object.keys(incoming)])]
    .filter((key) => !isDeepStrictEqual(known[key], incoming[key]))
    .sort();
}

/** Each view's tools, merging the sources that map to it (the roster and
 *  subagent phases' main threads are all `main` in `auto`). Throws when two
 *  sources of one view disagree on a tool: one copy per view could not
 *  record that. */
function viewCaptures(capture: RawCapture): Map<string, ViewCapture> {
  const views = new Map<string, ViewCapture>();
  for (const source of capture.sources) {
    const view = sourceView(source);
    const label = `${source.phase}, ${source.thread} thread`;
    const otherModels = source.models.filter(
      (model) => model !== CAPTURE_MODEL,
    );
    if (otherModels.length > 0) {
      throw new Error(
        `${label} sent tools on ${otherModels.join(", ")}, not ${CAPTURE_MODEL}`,
      );
    }
    const known = views.get(viewKey(view)) ?? {
      tools: new Map<string, ToolCopy>(),
      roster: null,
    };
    views.set(viewKey(view), known);
    known.roster ??= source.deferred_tool_roster;
    for (const { defer_loading: deferLoading, ...definition } of source.tools) {
      const incoming: ToolCopy = {
        definition,
        isDeferred: deferLoading === true,
        source: label,
      };
      const prior = known.tools.get(definition.name);
      if (prior === undefined) {
        known.tools.set(definition.name, incoming);
        continue;
      }
      const keys = differingKeys(
        { ...prior.definition, isDeferred: prior.isDeferred },
        { ...incoming.definition, isDeferred: incoming.isDeferred },
      );
      if (keys.length > 0) {
        throw new Error(
          `${definition.name} differs within ${describeView(view)} ` +
            `(${keys.join(", ")}) between ${prior.source} and ${label}`,
        );
      }
    }
  }
  return views;
}

export function isBuiltIn(name: string): boolean {
  return !name.startsWith("mcp__");
}

/** A CLI-defined built-in with a schema to generate a type from. */
function isTypedBuiltIn({ definition }: ToolCopy): boolean {
  return isBuiltIn(definition.name) && definition.input_schema !== undefined;
}

/** Fails the capture when a run missed what it was for: a main-thread
 *  roster tool never loaded, a subagent never spawned, or a main thread
 *  whose tools or deferral depend on the permission mode (`capturedIn`
 *  records one deferral per thread). */
function checkCompleteness(views: ReadonlyMap<string, ViewCapture>): void {
  const [autoMain, defaultMain] = (["auto", "default"] as const).map(
    (permissionMode) => {
      const view: CaptureView = { thread: "main", permissionMode };
      const captured = views.get(viewKey(view));
      if (captured === undefined) {
        throw new Error(`no requests captured from ${describeView(view)}`);
      }
      const missing = (captured.roster ?? [])
        .filter(isBuiltIn)
        .filter((name) => !captured.tools.has(name));
      if (missing.length > 0) {
        throw new Error(
          `roster tools never captured from ${describeView(view)} ` +
            `(ToolSearch loading failed?): ${missing.join(", ")}`,
        );
      }
      return captured.tools;
    },
  );
  const modeDependent = [
    ...new Set([...(autoMain?.keys() ?? []), ...(defaultMain?.keys() ?? [])]),
  ]
    .filter(isBuiltIn)
    .filter(
      (name) =>
        autoMain?.get(name)?.isDeferred !== defaultMain?.get(name)?.isDeferred,
    )
    .sort();
  if (modeDependent.length > 0) {
    throw new Error(
      "the main thread's tools or their deferral differ between auto and " +
        `default mode: ${modeDependent.join(", ")}`,
    );
  }
  for (const thread of ["general-purpose", "web-fetch"] as const) {
    if (!views.has(viewKey({ thread, permissionMode: "auto" }))) {
      throw new Error(
        `no ${thread} subagent request captured (did the Agent call run?)`,
      );
    }
  }
}

/** One tool's stored copy, from its copies in CAPTURE_VIEWS order. Throws
 *  when a copy differs in anything but its description and deferral. */
function capturedTool(
  copies: readonly (CaptureView & { copy: ToolCopy })[],
): CapturedTool {
  const [stored, ...others] = copies;
  if (stored === undefined) {
    throw new Error("capturedTool needs at least one copy");
  }
  const { definition } = stored.copy;
  const { description, input_schema: inputSchema } = definition;
  if (description === undefined || inputSchema === undefined) {
    throw new Error(`${definition.name} has no description or input_schema`);
  }
  const descriptionVariants: DescriptionVariant[] = [];
  for (const { thread, permissionMode, copy } of others) {
    const keys = differingKeys(definition, copy.definition).filter(
      (key) => key !== "description",
    );
    if (keys.length > 0) {
      throw new Error(
        `${definition.name}'s copy in ${describeView({ thread, permissionMode })} ` +
          `changes ${keys.join(", ")}: tool-schemas.json records one per tool`,
      );
    }
    const variant = copy.definition.description;
    if (variant === undefined) {
      throw new Error(
        `${definition.name} has no description in ${describeView({ thread, permissionMode })}`,
      );
    }
    if (variant !== description) {
      descriptionVariants.push({
        thread,
        permissionMode,
        description: variant,
      });
    }
  }
  return {
    ...definition,
    description,
    input_schema: inputSchema,
    capturedIn: copies
      .filter(({ permissionMode }) => permissionMode === "auto")
      .map(({ thread, copy }) => ({ thread, isDeferred: copy.isDeferred })),
    ...(descriptionVariants.length > 0 && { descriptionVariants }),
  };
}

/** The built-in tools of a raw capture, in the tool-schemas.json shape,
 *  and one report line per view: its tools and its copies whose
 *  description differs from the stored one. Account-level `mcp__*` tools
 *  are filtered out, so the result is a function of the claude version,
 *  not of the capturing account. */
export function assembleTools(capture: RawCapture): {
  tools: CapturedTool[];
  report: string[];
} {
  const views = viewCaptures(capture);
  checkCompleteness(views);
  const names = [
    ...new Set(
      [...views.values()].flatMap(({ tools }) =>
        [...tools.values()]
          .filter(isTypedBuiltIn)
          .map(({ definition }) => definition.name),
      ),
    ),
  ].sort();
  const tools = names.map((name) =>
    capturedTool(
      CAPTURE_VIEWS.flatMap((view) => {
        const copy = views.get(viewKey(view))?.tools.get(name);
        return copy === undefined ? [] : [{ ...view, copy }];
      }),
    ),
  );
  const report = CAPTURE_VIEWS.flatMap((view) => {
    const captured = views.get(viewKey(view));
    if (captured === undefined) return [];
    const variants = tools
      .filter(({ descriptionVariants }) =>
        descriptionVariants?.some(
          (variant) =>
            variant.thread === view.thread &&
            variant.permissionMode === view.permissionMode,
        ),
      )
      .map(({ name }) => name);
    return [
      `${describeView(view)}: ${[...captured.tools.keys()].sort().join(", ")}; ` +
        (variants.length === 0
          ? "every description matches the stored copy"
          : `descriptions differing from the stored copy: ${variants.join(", ")}`),
    ];
  });
  return { tools, report };
}
