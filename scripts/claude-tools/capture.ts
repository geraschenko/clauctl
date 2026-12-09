/**
 * Captures the bundled claude's tool schemas by running it through an
 * mitmdump forward proxy (capture-addon.py) and recording the `tools` array
 * of its /messages requests. Phases (tool-schemas.ts's CapturePhase):
 *
 *  1. `auto-mode-roster`: a trivial prompt captures the
 *     immediately-loaded tools plus the deferred-tool roster from the
 *     request; then a prompt running `select:` ToolSearch queries for
 *     every deferred tool makes the API include their schemas in the next
 *     request's tools array.
 *  2. `default-mode-roster`: the ToolSearch prompt again, in the default
 *     mode, for the copies whose description depends on the mode (Bash).
 *  3. `general-purpose-agent` and `web-fetch-agent`, in `auto` mode: spawn a
 *     general-purpose agent and the web-fetch agent, for the tools only
 *     subagents get (SubagentHandback, and WebFetch below) and the
 *     subagents' copies of shared tools.
 *
 * tool-schemas.json holds one definition per tool (tool-schemas.ts's
 * CapturedTool): the wire definition without `defer_loading`, from the main
 * thread in `auto` mode when it carried the tool, else from the first subagent
 * that did. Each other thread and mode whose copy describes the tool
 * differently is a `descriptionVariants` entry (Bash in the default mode); a
 * copy differing in anything else, such as its input_schema, fails the capture.
 * Deferral is per thread: `capturedIn` lists each thread whose `auto`-mode
 * requests carried the tool and whether it was deferred there; the capture
 * fails if the main thread's tools or deferral differ between the modes. The
 * script prints each thread and mode's tools and which descriptions differ.
 *
 * Every run, subagents included, uses CAPTURE_MODEL (Opus 5.5): tool
 * descriptions depend on the model, and tool-schemas.json records which
 * model's they are.
 *
 * Every run pins CLAUDE_CODE_WEB_FETCH_AGENT=1, the roster that the rollout
 * of gate tengu_clever_orbit heads to: WebFetch is absent from the main
 * thread and carried only by the web-fetch agent. No flag-off phase checks
 * the main thread's WebFetch: its input_schema (all generated.ts uses) is
 * the same context-free schema in both threads, and only its description,
 * which nothing in clauctl reads, is computed per thread
 * (docs/derisk/tool-roster/FINDINGS.md).
 *
 * A forward proxy (HTTPS_PROXY) is required — pointing ANTHROPIC_BASE_URL at
 * a reverse proxy changes claude's tool surface (no deferred roster).
 *
 * Uses the parity harness's isolated CLAUDE_CONFIG_DIR (OAuth credentials —
 * verified to survive the MITM). Writes scripts/claude-tools/tool-schemas.json
 * (checked in): the built-in tools only (tool-schemas.ts's assembleTools),
 * stamped with the claude/SDK versions for
 * `generate.ts --check` — then regenerates src/view/element-view/tool-view/generated.ts,
 * so a single run leaves both files consistent.
 *
 * The built-in roster is NOT a pure function of the binary version: tools
 * carry `isEnabled()` predicates that consult the entrypoint, the
 * environment and server-fetched GrowthBook `tengu_*` gates, whose values
 * depend on the capturing account's experiment groups. Rerunning capture
 * can gain or lose tools without a version change. After writing, the
 * capture prints its roster drift (roster-drift.ts) against the previous
 * tool-schemas.json and the SDK's BUILTIN_TOOL_NAMES; tools a capture
 * session never has are listed there (docs/derisk/tool-roster/FINDINGS.md).
 *
 * Entry point: node scripts/claude-tools/capture.ts
 * Requires mitmdump on PATH (or $MITMDUMP).
 */

import { execFile, spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createConnection } from "node:net";
import { join, dirname } from "node:path";
// Aliased because promises-flavored setTimeout(ms, value) would otherwise
// shadow the global setTimeout(cb, ms) under the same name.
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { invariantOptions } from "../../src/core/options.ts";
import {
  claudeEnv,
  ensureClaudeConfigDir,
  resolveBundledClaude,
  workdirBase,
} from "../tui-parity/capture.ts";
import { regenerate } from "./generate.ts";
import { rosterDrift, rosterDriftReport } from "./roster-drift.ts";
import {
  assembleTools,
  CAPTURE_MODEL,
  PHASE_PERMISSION_MODE,
  PHASE_SUBAGENT,
  isBuiltIn,
  type CapturePhase,
  type RawCapture,
  type ToolSchemas,
} from "./tool-schemas.ts";

const execFileAsync = promisify(execFile);

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(scriptDir, "..", "..");
export const toolSchemasPath = join(scriptDir, "tool-schemas.json");

const PROXY_PORT = 18877;
const READY_TIMEOUT_MS = 15_000;

/** Polls until the proxy accepts TCP connections (mitmdump has no
 *  observable ready signal; backoff-polling is the sanctioned fallback). */
async function awaitProxyReady(port: number): Promise<void> {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  let delayMs = 100;
  for (;;) {
    const connected = await new Promise<boolean>((resolve) => {
      const socket = createConnection({ host: "127.0.0.1", port }, () => {
        socket.destroy();
        resolve(true);
      });
      socket.on("error", () => resolve(false));
    });
    if (connected) {
      return;
    }
    if (Date.now() > deadline) {
      throw new Error(`mitmdump not accepting connections on port ${port}`);
    }
    await delay(delayMs);
    delayMs = Math.min(delayMs * 2, 1_000);
  }
}

/**
 * The invoking shell may itself be a claude agent session (CLAUDECODE,
 * CLAUDE_CODE_*, AI_AGENT, …), and the bundled claude changes its tool
 * surface when it detects that — e.g. an inherited
 * CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC suppresses the feature-gate
 * fetch, leaving default gate values. Scrub those vars so the capture is a
 * function of the claude version and account, not of who ran the script
 * (verified 2026-08-28: an agent-shell capture differed from a user-shell
 * capture until scrubbed). DISABLE_TELEMETRY, DO_NOT_TRACK and
 * DISABLE_GROWTHBOOK turn the feature-gate client off the same way, and
 * arrive from the invoking session's settings.json `env`
 * (docs/derisk/tool-roster/FINDINGS.md, "Telemetry variables").
 */
function scrubbedEnv(): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) =>
        !/^(CLAUDE|AI_AGENT|DISABLE_TELEMETRY$|DO_NOT_TRACK$|DISABLE_GROWTHBOOK$)/.test(
          key,
        ),
    ),
  );
}

/** Marks each run's requests with its phase for capture-addon.py (its
 *  PHASE_HEADER). */
const PHASE_HEADER = "x-clauctl-capture-phase";

/** One SDK session of the capture: its phase decides its permission mode
 *  and which tools may run. */
interface CaptureRun {
  readonly phase: CapturePhase;
  readonly prompt: string;
  readonly maxTurns: number;
}

/** The tools a phase's runs let run. canUseTool denies the rest when
 *  asked; in `auto` mode the classifier decides first, so the prompts,
 *  not canUseTool, keep the model to these. */
function allowedTools(phase: CapturePhase): readonly string[] {
  return PHASE_SUBAGENT[phase] === undefined
    ? ["ToolSearch"]
    : ["Agent", "SubagentHandback", "ToolSearch", "WebFetch"];
}

/** One SDK session configured like the daemon's claude child (its
 *  invariant options and a canUseTool), so the tool surface is the one
 *  clauctl agents get: print mode (`claude -p`) omits AskUserQuestion.
 *  Throws if the session reports another permission mode than its
 *  phase's. */
async function runClaude(run: CaptureRun): Promise<void> {
  const workdir = join(workdirBase, "claude-tools");
  await mkdir(workdir, { recursive: true });
  const allowed = allowedTools(run.phase);
  const permissionMode = PHASE_PERMISSION_MODE[run.phase];
  const turn = query({
    prompt: run.prompt,
    options: {
      ...invariantOptions(),
      cwd: workdir,
      maxTurns: run.maxTurns,
      model: CAPTURE_MODEL,
      permissionMode,
      env: {
        ...scrubbedEnv(),
        ...claudeEnv,
        DISABLE_AUTOUPDATER: "1",
        // The roster the rollout of gate tengu_clever_orbit heads to, in
        // every run so all sources of the main thread agree: WebFetch
        // moves off the main thread (and off subagents that can spawn
        // agents) into the web-fetch agent; see the file comment.
        CLAUDE_CODE_WEB_FETCH_AGENT: "1",
        // claude sends these headers on every API request, its
        // subagents' included.
        ANTHROPIC_CUSTOM_HEADERS: `${PHASE_HEADER}: ${run.phase}`,
        HTTPS_PROXY: `http://127.0.0.1:${PROXY_PORT}`,
        NODE_TLS_REJECT_UNAUTHORIZED: "0",
      },
      canUseTool: (toolName, input) =>
        Promise.resolve(
          allowed.includes(toolName)
            ? { behavior: "allow", updatedInput: input }
            : {
                behavior: "deny",
                message: `tool-schema capture runs only ${allowed.join(", ")}`,
              },
        ),
    },
  });
  try {
    for await (const message of turn) {
      if (message.type === "system" && message.subtype === "init") {
        console.log(`claude: permission mode ${message.permissionMode}`);
        if (message.permissionMode !== permissionMode) {
          throw new Error(
            `phase ${run.phase} asked for ${permissionMode} mode, ` +
              `the session started in ${message.permissionMode}`,
          );
        }
      }
      if (message.type === "result") {
        console.log(`claude: ${message.subtype}`);
        break;
      }
    }
  } finally {
    turn.close();
  }
}

/** ToolSearch prompt loading every deferred built-in tool's schema. */
function toolSearchPrompt(names: string[]): string {
  const queries: string[] = [];
  for (let i = 0; i < names.length; i += 5) {
    queries.push(`- select:${names.slice(i, i + 5).join(",")}`);
  }
  return (
    "Call the ToolSearch tool once for each of these queries, exactly as written:\n" +
    `${queries.join("\n")}\n` +
    'Do NOT invoke any of the loaded tools. When all queries are done, respond with "done".'
  );
}

/** Prompts spawning each subagent phase's subagent, which stops at its
 *  first chance. `model "opus"` keeps the subagent on CAPTURE_MODEL: the
 *  web-fetch agent's definition would otherwise pick haiku for
 *  subscribers (FINDINGS, "WebFetch"). */
const SUBAGENT_PROMPTS = {
  "general-purpose-agent":
    'Call the Agent tool exactly once, with subagent_type "general-purpose", model "opus", ' +
    'description "handback probe" and prompt "Report the single word done to your caller. Use no other tool." ' +
    'When it returns, respond with "done".',
  "web-fetch-agent":
    'Call the Agent tool exactly once, with subagent_type "web-fetch", model "opus", ' +
    'description "fetch example.com" and prompt "Fetch https://example.com and report its title in one line." ' +
    'When it returns, respond with "done".',
} as const satisfies Partial<Record<CapturePhase, string>>;

async function readRawCapture(path: string): Promise<RawCapture> {
  const raw = JSON.parse(await readFile(path, "utf8")) as RawCapture;
  if (raw.drift_detected) {
    throw new Error("schema drift detected during capture (see mitmdump log)");
  }
  return raw;
}

async function claudeVersion(): Promise<string> {
  const { stdout } = await execFileAsync(
    resolveBundledClaude(),
    ["--version"],
    {
      env: { ...scrubbedEnv(), ...claudeEnv },
    },
  );
  const version = stdout.trim().split(/\s/)[0];
  if (version === undefined || version === "") {
    throw new Error(`unparseable claude --version output: ${stdout}`);
  }
  return version;
}

async function sdkVersion(): Promise<string> {
  const packageJson = JSON.parse(
    await readFile(
      join(
        repoRoot,
        "node_modules",
        "@anthropic-ai",
        "claude-agent-sdk",
        "package.json",
      ),
      "utf8",
    ),
  ) as { version: string };
  return packageJson.version;
}

/** The checked-in capture's tool names; undefined before the first. */
async function previousToolNames(): Promise<string[] | undefined> {
  if (!existsSync(toolSchemasPath)) return undefined;
  const previous = JSON.parse(
    await readFile(toolSchemasPath, "utf8"),
  ) as ToolSchemas;
  return previous.tools.map((tool) => tool.name);
}

async function main(): Promise<void> {
  await ensureClaudeConfigDir();
  const rawPath = join(workdirBase, "claude-tools", "raw-capture.json");
  await mkdir(dirname(rawPath), { recursive: true });
  await rm(rawPath, { force: true });

  const mitmdump: ChildProcess = spawn(
    process.env.MITMDUMP ?? "mitmdump",
    [
      "--listen-port",
      String(PROXY_PORT),
      "--ssl-insecure",
      "--set",
      "flow_detail=0",
      "-s",
      join(scriptDir, "capture-addon.py"),
      "--set",
      `output_path=${rawPath}`,
    ],
    { stdio: ["ignore", "inherit", "inherit"] },
  );
  const mitmdumpExit = new Promise<void>((resolve, reject) => {
    mitmdump.on("exit", () => resolve());
    mitmdump.on("error", reject);
  });

  try {
    await awaitProxyReady(PROXY_PORT);

    console.log("phase auto-mode-roster: discovery prompt");
    await runClaude({
      phase: "auto-mode-roster",
      prompt: "Respond with just the word hello.",
      maxTurns: 1,
    });
    const discovery = (await readRawCapture(rawPath)).sources.find(
      ({ phase, thread }) => phase === "auto-mode-roster" && thread === "main",
    );
    if (discovery?.deferred_tool_roster == null) {
      throw new Error(
        "no deferred-tool roster captured by the discovery prompt",
      );
    }
    const captured = new Set(discovery.tools.map((tool) => tool.name));
    const toLoad = discovery.deferred_tool_roster
      .filter(isBuiltIn)
      .filter((name) => !captured.has(name));
    // The default-mode run loads the same tools, so that every main-thread
    // tool has a copy in each mode; it needs no discovery prompt of its
    // own, as its first request carries the up-front tools.
    const rosterPrompt =
      toLoad.length > 0
        ? toolSearchPrompt(toLoad)
        : "Respond with just the word hello.";
    for (const phase of ["auto-mode-roster", "default-mode-roster"] as const) {
      console.log(`phase ${phase}: loading ${toLoad.length} deferred tools`);
      await runClaude({ phase, prompt: rosterPrompt, maxTurns: 5 });
    }

    for (const phase of ["general-purpose-agent", "web-fetch-agent"] as const) {
      console.log(`phase ${phase}: spawning a subagent`);
      await runClaude({ phase, prompt: SUBAGENT_PROMPTS[phase], maxTurns: 2 });
    }
  } finally {
    mitmdump.kill("SIGTERM");
    await mitmdumpExit;
  }

  const { tools, report } = assembleTools(await readRawCapture(rawPath));
  console.log(
    ["threads and modes:", ...report.map((line) => `  ${line}`)].join("\n"),
  );
  const output: ToolSchemas = {
    claudeVersion: await claudeVersion(),
    sdkVersion: await sdkVersion(),
    model: CAPTURE_MODEL,
    tools,
  };
  const previous = await previousToolNames();
  await writeFile(toolSchemasPath, JSON.stringify(output, null, 2) + "\n");
  console.log(
    `wrote ${toolSchemasPath}: ${output.tools.length} tools ` +
      `(claude ${output.claudeVersion}, sdk ${output.sdkVersion}, ${output.model})`,
  );
  const driftReport = rosterDriftReport(
    rosterDrift(
      output.tools.map((tool) => tool.name),
      previous,
      await readFile(resolveBundledClaude()),
    ),
  );
  console.log(
    driftReport.length === 0
      ? "roster drift: none"
      : ["roster drift:", ...driftReport.map((line) => `  ${line}`)].join("\n"),
  );
  await regenerate();
}

if (process.argv[1] !== undefined) {
  if (import.meta.url === pathToFileURL(process.argv[1]).href) {
    main().catch((error: unknown) => {
      console.error(error);
      process.exitCode = 1;
    });
  }
}
