import eslint from "@eslint/js";
import tseslint from "typescript-eslint";

// Barrels: a directory is imported through its one surface file.
// A barrel directory's `*-fixtures.ts` module is its surface for tests
// (depcruise's test-only-code keeps production modules off it).
const barrelPatterns = [
  {
    group: [
      "**/agent-state/*",
      "!**/agent-state/index.ts",
      "!**/agent-state/*-fixtures.ts",
    ],
    message: "Import agent-state/index.ts; the siblings are implementation.",
  },
  {
    group: ["**/observe-event/*", "!**/observe-event/index.ts"],
    message: "Import observe-event/index.ts; the siblings are implementation.",
  },
  {
    group: ["**/protocol/*", "!**/protocol/index.ts"],
    message: "Import protocol/index.ts; the siblings are implementation.",
  },
  {
    group: ["**/protocol-client/*", "!**/protocol-client/index.ts"],
    message:
      "Import protocol-client/index.ts; the siblings are implementation.",
  },
  {
    group: ["**/protocol-server/*", "!**/protocol-server/index.ts"],
    message:
      "Import protocol-server/index.ts; the siblings are implementation.",
  },
  {
    group: ["**/entry-view/*", "!**/entry-view/index.ts"],
    message: "Import entry-view/index.ts; the siblings are implementation.",
  },
  {
    group: ["**/attachment-view/*", "!**/attachment-view/index.ts"],
    message:
      "Import attachment-view/index.ts; the siblings are implementation.",
  },
  {
    group: ["**/tool-view/*", "!**/tool-view/index.ts"],
    message: "Import tool-view/index.ts; the siblings are implementation.",
  },
  {
    group: ["**/interactive-mode/*", "!**/interactive-mode/index.ts"],
    message:
      "Import interactive-mode/index.ts; the siblings are implementation.",
  },
  {
    group: ["**/transcript/*", "!**/transcript/index.ts"],
    message: "Import transcript/index.ts; the siblings are implementation.",
  },
];

/** Inside a barrel, siblings import each other, never their own barrel. */
const barrelImplementation = (dir) => ({
  files: [`src/${dir}/**`],
  ignores: [`src/${dir}/index.ts`],
  rules: {
    "no-restricted-imports": [
      "error",
      {
        patterns: [
          ...barrelPatterns,
          {
            group: [
              "./index.ts",
              "../index.ts",
              `**/${dir.split("/").at(-1)}/index.ts`,
            ],
            message:
              "A barrel's implementation imports its siblings, not the barrel.",
          },
        ],
      },
    ],
  },
});

export default tseslint.config(
  { ignores: ["dist/**", "node_modules/**"] },
  eslint.configs.recommended,
  tseslint.configs.recommended,
  // Plain-JavaScript scripts run under node; `no-undef` needs its globals
  // named (TypeScript files get this check from the compiler).
  {
    files: ["scripts/**/*.mjs"],
    languageOptions: {
      globals: { console: "readonly", process: "readonly" },
    },
  },
  // A switch on a union names every variant; a default would absorb a new one.
  {
    files: ["**/*.ts"],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "@typescript-eslint/switch-exhaustiveness-check": [
        "error",
        {
          allowDefaultCaseForExhaustiveSwitch: false,
          considerDefaultExhaustiveForUnions: false,
        },
      ],
    },
  },
  {
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      // `{ sessionId }`, not `{ sessionId: sessionId }`.
      "object-shorthand": ["error", "properties"],
      // The same in a destructuring pattern, an import and an export.
      "no-useless-rename": "error",
      // One import statement per module (a separate `import type` allowed).
      "no-duplicate-imports": ["error", { allowSeparateTypeImports: true }],
      "no-restricted-imports": ["error", { patterns: barrelPatterns }],
    },
  },
  // Markdown renders in one place (markdownLines), so every presentation
  // renders it alike. The typescript-eslint rule, so that per-directory
  // no-restricted-imports options don't replace it.
  {
    files: ["**/*.ts"],
    ignores: ["src/view/style/markdown.ts"],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "@earendil-works/pi-tui",
              importNames: ["Markdown"],
              message:
                "Render markdown with markdownLines (src/view/style/markdown.ts).",
            },
          ],
        },
      ],
    },
  },
  // Every live SDK test's frames pass the harness's check, so that a
  // passing run saw no frame outside SdkFrame
  // (src/core/protocol/sdk-frame.ts).
  {
    files: ["tests/sdk/**"],
    ignores: ["tests/sdk/harness.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: barrelPatterns,
          paths: [
            {
              name: "@anthropic-ai/claude-agent-sdk",
              importNames: ["query"],
              message: "Start the CLI with tests/sdk/harness.ts `query`.",
            },
          ],
        },
      ],
    },
  },
  // Every event is observed by foldEvent alone.
  {
    files: ["src/core/agent-state/*.ts"],
    ignores: ["src/core/agent-state/next-agent-state.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            ...barrelPatterns,
            {
              group: ["**/observe-event/index.ts"],
              importNames: ["observeEvent"],
              message:
                "observeEvent is called by foldEvent (next-agent-state.ts) only.",
            },
          ],
        },
      ],
    },
  },
  barrelImplementation("core/agent-state"),
  barrelImplementation("core/protocol"),
  barrelImplementation("core/protocol-client"),
  barrelImplementation("core/protocol-server"),
  barrelImplementation("view/entry-view"),
  barrelImplementation("view/entry-view/attachment-view"),
  barrelImplementation("view/entry-view/tool-view"),
  barrelImplementation("tui/interactive-mode"),
  barrelImplementation("tui/transcript"),
  {
    files: ["src/core/agent-state/observe-event/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["./index.ts", "**/observe-event/index.ts"],
              message:
                "A barrel's implementation imports its siblings, not the barrel.",
            },
          ],
        },
      ],
    },
  },
  // An id is branded only by the functions of src/core/ids.ts (tests:
  // src/core/id-fixtures.ts), so a cast or a type guard cannot assign a
  // uuid a role it does not have. That covers a cast to a shape that
  // mentions a brand: a cast describing raw SDK or session-file data says
  // UUID, and a cast of a response names the response type.
  {
    files: ["**/*.ts"],
    ignores: ["src/core/ids.ts", "src/core/id-fixtures.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...[
          "TSAsExpression > .typeAnnotation TSTypeReference",
          "TSAsExpression > TSTypeReference.typeAnnotation",
          "TSTypePredicate TSTypeReference",
        ].map((selector) => ({
          selector: `${selector}[typeName.name=/^(NodeId|EntryId|SessionId)$/]`,
          message:
            "Brand an id through src/core/ids.ts (asEntryId, parseEntryId, …); in tests, through src/core/id-fixtures.ts.",
        })),
      ],
    },
  },
  // A diagnostic measures a directory's internals (tracker-memory.ts
  // rebuilds the daemon's startup path from them), so it imports past the
  // barrels.
  {
    files: ["scripts/diagnostic/**"],
    rules: { "no-restricted-imports": "off" },
  },
);
