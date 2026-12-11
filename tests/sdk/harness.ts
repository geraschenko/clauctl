// Scratch-config plumbing shared by the sdk tests (tests/sdk/*.test.ts)
// and the derisk probes (docs/derisk/*/harness.mjs re-exports it).
//
// SECURITY: never writes to the real ~/.claude. Every session runs with
// env = baseEnv(...), which points CLAUDE_CONFIG_DIR at a scratch dir seeded
// with a mode-0600 COPY of ~/.claude/.credentials.json. The copied access
// token stays valid for hours and scratch CLIs don't refresh before expiry,
// so the real session's refresh-token family is not rotated. Onboarding
// state is the real ~/.claude.json with its project list cleared. Uses the
// SDK-bundled `claude` binary. The copy lives only as long as the importing
// process (credential-copies.ts); the rest of the scratch dir stays for
// inspection.
//
// TELEMETRY: probes deliberately put sessions into error-shaped states
// (crashes between tool call and result, malformed boundary playlists), which
// would otherwise stream telemetry and error reports that look like organic
// failures. Essential-traffic mode suppresses both (DISABLE_TELEMETRY alone
// leaves error reporting on). Set here at module scope so it covers every
// probe path: spawned CLIs inherit it via baseEnv's process.env spread, and
// in-process SDK calls read process.env directly.
//
// LIVE GATE: importing this module throws unless CLAUCTL_LIVE_CLI=1. Its
// importers run the real CLI against the API, which is slow and costs
// usage, and some rewrite checked-in captures; the gate keeps an unscoped
// test runner (vitest, `node --test` without a path) from starting them.
// `npm run test:sdk` sets it; docs/derisk/AGENTS.md says how to run a probe.
//
// COLOUR: the CLI's chalk level comes from FORCE_COLOR (and NO_COLOR) before
// it looks at stdout, which the SDK always pipes; at level > 0 transcript
// text such as /compact's <local-command-stdout> is wrapped in dim ANSI.
// `node --test` sets FORCE_COLOR=1 in each test file's process when its own
// stdout is a colour TTY, so the same binary would write ANSI from a terminal
// and plain text from a pipe. Deleting both at module scope gives every probe
// path the piped-stdout default (level 0), which the checked-in literals
// were generated with (the /compact rows of tests/sdk/hook-events/generated/
// fail if a colour level leaks in). The Bash tool's child env also depends on them: with
// FORCE_COLOR unset the CLI adds its own NO_COLOR default.

import fs from "node:fs";
import path from "node:path";
import { after } from "node:test";
import { fileURLToPath } from "node:url";
import { query as sdkQuery, type Query } from "@anthropic-ai/claude-agent-sdk";
import {
  isUnpinnedSystemFrame,
  knownSdkFrame,
  type SdkFrame,
} from "../../src/core/protocol/index.ts";
import { writeCredentialCopy } from "./credential-copies.ts";

if (process.env.CLAUCTL_LIVE_CLI !== "1") {
  throw new Error(
    "tests/sdk/harness.ts runs the live CLI; set CLAUCTL_LIVE_CLI=1 " +
      "(npm run test:sdk does) to run SDK tests or derisk probes",
  );
}

// See TELEMETRY note above; docs/derisk/AGENTS.md states the policy.
process.env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = "1";
// See COLOUR note above.
delete process.env.FORCE_COLOR;
delete process.env.NO_COLOR;

export const REPO_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
// Derisk probes reference case dirs under this root as string literals.
const SCRATCH_ROOT = "/tmp/clauctl-cbi-derisk";
const CRED_SOURCE = `${process.env.HOME}/.claude/.credentials.json`;
const CLAUDE_JSON_SOURCE = `${process.env.HOME}/.claude.json`;

// Live checks must exercise the SDK clauctl ships: the installed package has
// to equal package.json's exact pin (README Hygiene). Derisk reports record
// which version produced them.
export function assertVersions(): { sdk: string } {
  const pinned: string = JSON.parse(
    fs.readFileSync(path.join(REPO_DIR, "package.json"), "utf8"),
  ).dependencies["@anthropic-ai/claude-agent-sdk"];
  const installed: string = JSON.parse(
    fs.readFileSync(
      path.join(
        REPO_DIR,
        "node_modules/@anthropic-ai/claude-agent-sdk/package.json",
      ),
      "utf8",
    ),
  ).version;
  if (installed !== pinned) {
    throw new Error(
      `installed SDK ${installed} != package.json pin ${pinned} — run npm ci`,
    );
  }
  return { sdk: installed };
}

/** How the scratch dir's credentials relate to the real ones: `"copy"`
 *  keeps the real expiry (and refuses near expiry, see SECURITY);
 *  `"never-expiring"` stamps `expiresAt` far ahead so the CLI never
 *  attempts a refresh — for runs whose requests never reach the API. */
export type CredentialSeed = "copy" | "never-expiring";

// Fresh scratch CLAUDE_CONFIG_DIR seeded with auth. One per case. `settings`,
// when given, becomes the scratch dir's settings.json (the user tier).
export function makeConfigDir(
  caseName: string,
  settings?: Record<string, unknown>,
  credentials: CredentialSeed = "copy",
): string {
  const dir = `${SCRATCH_ROOT}/${caseName}`;
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const creds = JSON.parse(fs.readFileSync(CRED_SOURCE, "utf8"));
  const expiresAt: number = creds.claudeAiOauth?.expiresAt ?? 0;
  if (credentials === "never-expiring") {
    creds.claudeAiOauth = {
      ...creds.claudeAiOauth,
      expiresAt: Date.now() + 365 * 24 * 60 * 60 * 1000,
    };
  } else if (expiresAt - Date.now() < 15 * 60 * 1000) {
    throw new Error(
      `~/.claude access token expires at ${new Date(expiresAt).toISOString()} — ` +
        `refusing to run (a scratch-CLI refresh could rotate the real session's tokens)`,
    );
  }
  writeCredentialCopy(`${dir}/.credentials.json`, creds);
  // .claude.json carries onboarding state; without it the CLI may block on
  // first-run prompts. Projects are cleared so no real trust state leaks in.
  const claudeJson = JSON.parse(fs.readFileSync(CLAUDE_JSON_SOURCE, "utf8"));
  fs.writeFileSync(
    `${dir}/.claude.json`,
    JSON.stringify({ ...claudeJson, projects: {} }),
  );
  if (settings !== undefined) {
    fs.writeFileSync(`${dir}/settings.json`, JSON.stringify(settings));
  }
  return dir;
}

export function baseEnv(
  configDir: string,
  extra: Record<string, string> = {},
): NodeJS.ProcessEnv {
  return { ...process.env, CLAUDE_CONFIG_DIR: configDir, ...extra };
}

/** A `Query` typed by what it yields at runtime. */
export type SdkFrameQuery = Omit<Query, keyof AsyncGenerator> &
  AsyncGenerator<SdkFrame, void>;

/** Queries this test file started, closed when its tests end: a CLI left
 *  running keeps the file's process alive, and `node --test` waits for it
 *  without limit. */
const startedQueries: Query[] = [];
after(() => {
  for (const startedQuery of startedQueries) startedQuery.close();
});

/** The SDK's `query`; iterating it fails on a frame `knownSdkFrame`
 *  rejects, and on an unpinned one, which the test has then shown how to
 *  provoke. Every test under tests/sdk starts its CLI through this one
 *  (eslint `no-restricted-imports`), so a live run that passes saw no frame
 *  outside `SdkFrame` (src/core/protocol/sdk-frame.ts). */
export function query(params: Parameters<typeof sdkQuery>[0]): SdkFrameQuery {
  const checkedQuery = sdkQuery(params);
  startedQueries.push(checkedQuery);
  const sdkNext = checkedQuery.next.bind(checkedQuery);
  checkedQuery.next = async (...args) => {
    const result = await sdkNext(...args);
    if (result.done !== true) {
      const frame = knownSdkFrame(result.value);
      const complaint =
        frame === undefined
          ? "the CLI sent a frame outside SdkFrame; declare it in " +
            "src/core/protocol/sdk-frame.ts"
          : isUnpinnedSystemFrame(frame)
            ? "this test provoked an unpinned frame; pin it " +
              "(docs/follow-ups/undeclared-frames-unpinned.md)"
            : undefined;
      if (complaint !== undefined) {
        // `for await` does not close an iterator whose `next` rejects, and
        // the CLI left running would keep the test file alive.
        checkedQuery.close();
        throw new Error(`${complaint}: ${JSON.stringify(result.value)}`);
      }
    }
    return result;
  };
  // `for await` must go through the checked `next`, however the SDK's own
  // iterator method is written.
  checkedQuery[Symbol.asyncIterator] = () => checkedQuery;
  return checkedQuery as SdkFrameQuery;
}
