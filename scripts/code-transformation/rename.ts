/**
 * Renames declared symbols through TypeScript's language service, so each
 * rename follows the symbol across files and leaves equal text alone.
 * See README.md. Usage:
 *   node scripts/code-transformation/rename.ts <renames file>
 * Each line of the renames file: <file>:<line or *>:<old name>:<new name>
 * `*` renames every declaration of that name in the file: a variable,
 * parameter, destructured name, function, type alias, interface or
 * property. A property rename also reaches properties of the
 * same name in types TypeScript relates to it through a union, so check
 * the files it writes. For each `*` line the script prints how many
 * declarations it renamed and their line numbers: same-named locals in
 * unrelated scopes are among them. Lines starting with `#` are comments.
 *
 * A rename is skipped, with a message, when the new name is already in
 * scope where the symbol is used: it could capture or shadow another
 * symbol. Exit 1 when any line was skipped or matched nothing.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

const root = process.cwd();
const renameLines = readFileSync(process.argv[2]!, "utf8")
  .split("\n")
  .filter((line) => line.trim() !== "" && !line.startsWith("#"));

const config = ts.readConfigFile(join(root, "tsconfig.json"), ts.sys.readFile);
const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, root);
const texts = new Map<string, string>();
const versions = new Map<string, number>();
const changedFiles = new Set<string>();

const host: ts.LanguageServiceHost = {
  getScriptFileNames: () => parsed.fileNames,
  getScriptVersion: (fileName) => String(versions.get(fileName) ?? 0),
  getScriptSnapshot: (fileName) => {
    let text = texts.get(fileName);
    if (text === undefined) {
      if (!ts.sys.fileExists(fileName)) {
        return undefined;
      }
      text = ts.sys.readFile(fileName)!;
      texts.set(fileName, text);
    }
    return ts.ScriptSnapshot.fromString(text);
  },
  getCurrentDirectory: () => root,
  getCompilationSettings: () => parsed.options,
  getDefaultLibFileName: ts.getDefaultLibFilePath,
  fileExists: ts.sys.fileExists,
  readFile: ts.sys.readFile,
  readDirectory: ts.sys.readDirectory,
  directoryExists: ts.sys.directoryExists,
  getDirectories: ts.sys.getDirectories,
};
const service = ts.createLanguageService(host);

function declarationPositions(
  fileName: string,
  lineSpec: string,
  oldName: string,
): number[] {
  const sourceFile = service.getProgram()!.getSourceFile(fileName)!;
  const positions: number[] = [];
  const visit = (node: ts.Node): void => {
    if (
      (ts.isVariableDeclaration(node) ||
        ts.isParameter(node) ||
        ts.isBindingElement(node) ||
        ts.isFunctionDeclaration(node) ||
        ts.isTypeAliasDeclaration(node) ||
        ts.isInterfaceDeclaration(node) ||
        ts.isPropertySignature(node) ||
        ts.isPropertyDeclaration(node)) &&
      node.name !== undefined &&
      ts.isIdentifier(node.name) &&
      node.name.text === oldName
    ) {
      const start = node.name.getStart();
      const line = sourceFile.getLineAndCharacterOfPosition(start).line + 1;
      if (lineSpec === "*" || Number(lineSpec) === line) {
        positions.push(start);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return positions;
}

function nodeAt(sourceFile: ts.SourceFile, position: number): ts.Node {
  let found: ts.Node = sourceFile;
  const visit = (node: ts.Node): void => {
    if (node.getStart() <= position && position < node.getEnd()) {
      found = node;
      ts.forEachChild(node, visit);
    }
  };
  visit(sourceFile);
  return found;
}

/** Whether `newName` is visible as a value anywhere the symbol is used. */
function collides(
  locations: readonly ts.RenameLocation[],
  newName: string,
): boolean {
  const program = service.getProgram()!;
  const checker = program.getTypeChecker();
  return locations.some((location) => {
    const sourceFile = program.getSourceFile(location.fileName)!;
    const node = nodeAt(sourceFile, location.textSpan.start);
    return checker
      .getSymbolsInScope(node, ts.SymbolFlags.Value)
      .some((symbol) => symbol.name === newName);
  });
}

let skippedCount = 0;
let unmatchedCount = 0;
for (const renameLine of renameLines) {
  const [relativePath, lineSpec, oldName, newName] = renameLine.split(":") as [
    string,
    string,
    string,
    string,
  ];
  const fileName = join(root, relativePath);
  // Positions shift after each rename, so find one declaration at a time.
  // A rename adds no line break, so a declaration's line stays valid.
  const declarationLines: number[] = [];
  let isSkipped = false;
  for (;;) {
    const [position] = declarationPositions(fileName, lineSpec, oldName);
    if (position === undefined) {
      break;
    }
    declarationLines.push(
      service
        .getProgram()!
        .getSourceFile(fileName)!
        .getLineAndCharacterOfPosition(position).line + 1,
    );
    const locations = service.findRenameLocations(
      fileName,
      position,
      false,
      false,
      { providePrefixAndSuffixTextForRename: true },
    );
    if (locations === undefined || collides(locations, newName)) {
      console.log(`SKIPPED (${newName} in scope): ${renameLine}`);
      skippedCount++;
      isSkipped = true;
      break;
    }
    const byFile = new Map<string, ts.RenameLocation[]>();
    for (const location of locations) {
      byFile.set(location.fileName, [
        ...(byFile.get(location.fileName) ?? []),
        location,
      ]);
    }
    for (const [locationFile, fileLocations] of byFile) {
      let text = texts.get(locationFile) ?? ts.sys.readFile(locationFile)!;
      const descending = [...fileLocations].sort(
        (a, b) => b.textSpan.start - a.textSpan.start,
      );
      for (const location of descending) {
        const { start, length } = location.textSpan;
        text =
          text.slice(0, start) +
          (location.prefixText ?? "") +
          newName +
          (location.suffixText ?? "") +
          text.slice(start + length);
      }
      texts.set(locationFile, text);
      versions.set(locationFile, (versions.get(locationFile) ?? 0) + 1);
      changedFiles.add(locationFile);
    }
    if (lineSpec !== "*") {
      break;
    }
  }
  if (isSkipped) {
    // The declaration that collided was not renamed.
    declarationLines.pop();
  } else if (declarationLines.length === 0) {
    console.log(`NOT FOUND: ${renameLine}`);
    unmatchedCount++;
  }
  // `*` may reach same-named declarations in unrelated scopes; say which.
  if (lineSpec === "*" && declarationLines.length > 0) {
    console.log(
      `${declarationLines.length} declarations renamed (lines ${declarationLines.join(", ")}): ${renameLine}`,
    );
  }
}
for (const fileName of changedFiles) {
  writeFileSync(fileName, texts.get(fileName)!);
}
console.log(
  `${changedFiles.size} files written, ${skippedCount} skipped, ${unmatchedCount} not found`,
);
process.exit(skippedCount + unmatchedCount > 0 ? 1 : 0);
