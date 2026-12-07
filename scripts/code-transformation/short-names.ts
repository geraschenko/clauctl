/**
 * Lists the variables, parameters and destructured names whose name is one
 * or two letters, outside the kept conventions: `KEPT_NAMES`, the
 * `(a, b)` pair of a comparator, and `[r, g, b]` colour channels.
 * Generated files are not scanned. Read-only. Exits 1 when it lists any
 * (part of `npm run ready`). See README.md. Usage:
 *   node scripts/code-transformation/short-names.ts
 * Each output line: <file>:<line>:<column>:<name>:<T when the parameter
 * belongs to a type, not a function>: <the source line>
 */
import { readFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";

const root = process.cwd();
// `t` is node:test's context, `i` a loop index, `n` the number of a
// numbered fixture (`entryIdN(n)`); the rest are words or standard terms.
const KEPT_NAMES = new Set([
  "t",
  "i",
  "n",
  "fn",
  "fd",
  "id",
  "ui",
  "fs",
  "ok",
  "to",
  "at",
  "ms",
]);

function files(): string[] {
  const configPath = join(root, "tsconfig.json");
  const config = ts.readConfigFile(configPath, ts.sys.readFile);
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, root);
  return parsed.fileNames.filter(
    (name) => !name.includes("node_modules") && !name.includes("generated"),
  );
}

function isComparatorPair(node: ts.ParameterDeclaration): boolean {
  const names = node.parent.parameters.map((parameter) =>
    parameter.name.getText(),
  );
  return names.length === 2 && names[0] === "a" && names[1] === "b";
}

function isColourChannel(node: ts.BindingElement): boolean {
  const names = node.parent.elements.map((element) => element.getText());
  return names.join(",") === "r,g,b";
}

let shortNameCount = 0;
for (const fileName of files()) {
  const sourceFile = ts.createSourceFile(
    fileName,
    readFileSync(fileName, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  const lines = sourceFile.text.split("\n");
  const visit = (node: ts.Node): void => {
    if (
      (ts.isVariableDeclaration(node) ||
        ts.isParameter(node) ||
        ts.isBindingElement(node)) &&
      ts.isIdentifier(node.name)
    ) {
      const name = node.name.text;
      const isKept =
        KEPT_NAMES.has(name) ||
        (ts.isParameter(node) && isComparatorPair(node)) ||
        (ts.isBindingElement(node) && isColourChannel(node));
      const isTypeOnly =
        ts.isParameter(node) &&
        (ts.isFunctionTypeNode(node.parent) ||
          ts.isMethodSignature(node.parent) ||
          ts.isCallSignatureDeclaration(node.parent));
      if (/^[A-Za-z]{1,2}$/.test(name) && !isKept) {
        const { line, character } = sourceFile.getLineAndCharacterOfPosition(
          node.name.getStart(),
        );
        shortNameCount += 1;
        console.log(
          `${relative(root, fileName)}:${line + 1}:${character + 1}:${name}:${isTypeOnly ? "T" : ""}: ${lines[line]!.trim().slice(0, 90)}`,
        );
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
}
if (shortNameCount > 0) {
  console.error(
    `${shortNameCount} one- or two-letter name(s): give each a name that says what it holds, or add a convention to KEPT_NAMES with its meaning.`,
  );
  process.exitCode = 1;
}
