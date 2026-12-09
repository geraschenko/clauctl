/**
 * Per-tool permission dialog content (PermissionRendering), replicating
 * claude's prompts (scripts/tui-parity/capture-dialogs.ts captures the
 * bundled version's dialogs).
 * TUI-specific — a dialog, not transcript formatting — so it lives beside
 * the dialog rather than on the transcript's ToolView. Keyed by the
 * generated input types like toolViews; a tool without a view gets the
 * generic view: `Name(headerArg)` then one `key: value` line per input key.
 */

import { stringField } from "../core/generated/util.ts";
import { basename } from "node:path";
import {
  type ToolInputMap,
  type ToolName,
  toolViewFor,
} from "../view/element-view/index.ts";
import type { Style } from "../view/style/index.ts";

/** What a permission view renders with: the request's tool, its cwd
 *  (paths abbreviate against it) and the style. */
export interface PermissionViewContext {
  readonly cwd: string | undefined;
  readonly style: Style;
  readonly toolName: string;
}

/** A plain line (styled through `context.style`, wrapped by the component;
 *  `""` is a blank line), a markdown block the component renders, or a
 *  `╌` rule the component draws across the full width. */
export type PermissionBodyLine =
  | string
  | { readonly kind: "markdown"; readonly markdown: string }
  | { readonly kind: "rule" };

/** The rule claude frames a dialog's tool input with. */
export const DASHED_RULE: PermissionBodyLine = { kind: "rule" };

/** What a permission dialog shows above its options. */
export interface PermissionRendering {
  readonly title: string;
  readonly question: string;
  /** Body lines, each view framing its tool input between `DASHED_RULE`
   *  lines as claude does; the component indents and rules them. */
  readonly body: readonly PermissionBodyLine[];
}

export interface PermissionView<A> {
  render(args: A, context: PermissionViewContext): PermissionRendering;
}

/** ExitPlanMode is not among the generated tool inputs. */
export interface ExitPlanModeInput {
  plan?: string;
  /** claude's own copy of the plan, what ctrl+g edits. */
  planFilePath?: string;
}

const PROCEED = "Do you want to proceed?";

const lines = (text: string): string[] => text.split("\n");

const permissionViews: {
  [K in ToolName]?: PermissionView<ToolInputMap[K]>;
} & {
  ExitPlanMode: PermissionView<ExitPlanModeInput>;
} = {
  // Decided divergence: claude puts the description under the command;
  // the title carries it here so the body is the command alone.
  Bash: {
    render(args) {
      const description = stringField(args, "description");
      return {
        title:
          description === undefined ? "Bash command" : `Bash: ${description}`,
        question: PROCEED,
        body: framedBody([], [stringField(args, "command") ?? ""]),
      };
    },
  },
  Edit: {
    render(args, { style }) {
      const file = basename(stringField(args, "file_path") ?? "");
      return {
        title: "Edit file",
        question: `Do you want to make this edit to ${file}?`,
        // Decided divergence from claude's numbered file diff: the
        // replacement itself, unnumbered (the diff exists only once the
        // tool has run).
        body: framedBody(
          [file],
          [
            ...lines(stringField(args, "old_string") ?? "").map((line) =>
              style.error(`-${line}`),
            ),
            ...lines(stringField(args, "new_string") ?? "").map((line) =>
              style.success(`+${line}`),
            ),
          ],
        ),
      };
    },
  },
  Write: {
    render(args, { style }) {
      const file = basename(stringField(args, "file_path") ?? "");
      const content = lines(stringField(args, "content") ?? "");
      const width = String(content.length).length;
      // claude's line-number cell: the number padded to the widest one,
      // one space each side, all dim (docs/derisk/tui-parity/
      // diff-catalog-2.1.332.html, dialog-body-frame).
      return {
        title: "Create file",
        question: `Do you want to create ${file}?`,
        body: framedBody(
          [file],
          content.map(
            (line, index) =>
              `${style.dim(` ${String(index + 1).padStart(width)} `)}${line}`,
          ),
        ),
      };
    },
  },
  Read: {
    render: (args) => ({
      title: "Read file",
      question: PROCEED,
      body: framedBody([], [`Read(${stringField(args, "file_path") ?? ""})`]),
    }),
  },
  // Decided divergence: the url is the title (claude: a `url:` body line).
  WebFetch: {
    render(args) {
      const url = stringField(args, "url") ?? "";
      let host = url;
      try {
        host = new URL(url).hostname;
      } catch {
        // Not a URL: the raw text names the host well enough.
      }
      return {
        title: `Fetch: ${url}`,
        question: "Do you want to allow Claude to fetch this content?",
        body: framedBody(
          [`Claude wants to fetch content from ${host}`],
          [`prompt: ${stringField(args, "prompt") ?? ""}`],
        ),
      };
    },
  },
  ExitPlanMode: {
    render: (args) => ({
      title: "Ready to code?",
      question: "Would you like to proceed?",
      body: framedBody(
        ["Here is Claude's plan:"],
        [{ kind: "markdown", markdown: stringField(args, "plan") ?? "" }],
      ),
    }),
  },
};

/** A dialog body as claude 2.1.337 frames it: the lines under the title,
 *  a blank, the content between dashed rules, a blank before the question
 *  (docs/derisk/tui-parity/diff-catalog-2.1.337.html, dialog-blank-lines).
 *  The generic view keeps its own layout: claude's MCP dialog has neither
 *  blank. */
function framedBody(
  subtitleLines: readonly PermissionBodyLine[],
  contentLines: readonly PermissionBodyLine[],
): PermissionBodyLine[] {
  return [...subtitleLines, "", DASHED_RULE, ...contentLines, DASHED_RULE, ""];
}

function genericPermissionView(
  toolName: string,
  displayName: string | undefined,
): PermissionView<Record<string, unknown>> {
  return {
    render(args, { cwd }) {
      const arg = toolViewFor(toolName).callArg(args, cwd);
      return {
        title: displayName ?? toolName,
        question: PROCEED,
        body: [
          arg === undefined ? toolName : `${toolName}(${arg})`,
          DASHED_RULE,
          ...Object.entries(args).map(
            ([key, value]) => `${key}: ${JSON.stringify(value)}`,
          ),
          DASHED_RULE,
        ],
      };
    },
  };
}

/** The type-erasure point (as toolViewFor): callers hold the wire input as
 *  unknown; lookup by own property so a tool named `constructor` falls back
 *  to the generic view. */
export function permissionViewFor(
  toolName: string,
  displayName: string | undefined,
): PermissionView<unknown> {
  const view = Object.hasOwn(permissionViews, toolName)
    ? (permissionViews as Record<string, PermissionView<unknown> | undefined>)[
        toolName
      ]
    : undefined;
  return (
    view ??
    (genericPermissionView(toolName, displayName) as PermissionView<unknown>)
  );
}
