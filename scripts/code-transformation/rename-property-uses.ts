/**
 * Finishes a property rename whose declaration was renamed by hand: rewrites
 * each use of the old name that the type checker now rejects, and no other.
 * A same-named property of another type still type-checks, so it is left
 * alone. See README.md. Usage:
 *   node scripts/code-transformation/rename-property-uses.ts <old> <new>
 *
 * A use is rewritten only when the type it reads from or writes to has the
 * new name. `{ old }`, as a shorthand property or a destructured name,
 * becomes `{ new: old }`: the local keeps its name. Each such local is
 * printed as a rename.ts line, for renaming it in a second step.
 *
 * Prints the uses it left and the type errors that remain. Exit 1 when any
 * type error remains.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";

const root = process.cwd();
const [oldName, newName] = process.argv.slice(2);
if (oldName === undefined || newName === undefined) {
  console.error("usage: rename-property-uses.ts <old name> <new name>");
  process.exit(2);
}

// "Property 'x' does not exist on type T" (2339, and 2551 with a spelling
// suggestion) and "Object literal may only specify known properties"
// (2353, and 2561 with a suggestion).
const UNKNOWN_PROPERTY_CODES = new Set([2339, 2353, 2551, 2561]);

interface PropertyUse {
  /** The old name's token. */
  readonly token: ts.Identifier;
  /** The type the use reads the property from or writes it to. */
  readonly ownerType: ts.Type | undefined;
  /** Every part of a union owner must have the new name (a read), or one (an object literal, which targets one part). */
  readonly unionRule: "everyPart" | "somePart";
  /** The use is `{ old }`, so the token also names a local. */
  readonly isShorthand: boolean;
}

/** The property use `token` is the name of, if it is one. */
function propertyUseAt(
  token: ts.Identifier,
  checker: ts.TypeChecker,
): PropertyUse | undefined {
  const parent = token.parent;
  if (ts.isPropertyAccessExpression(parent) && parent.name === token) {
    return {
      token,
      ownerType: checker.getTypeAtLocation(parent.expression),
      unionRule: "everyPart",
      isShorthand: false,
    };
  }
  if (
    ts.isBindingElement(parent) &&
    ts.isObjectBindingPattern(parent.parent) &&
    (parent.propertyName ?? parent.name) === token
  ) {
    return {
      token,
      ownerType: checker.getTypeAtLocation(parent.parent),
      unionRule: "everyPart",
      isShorthand: parent.propertyName === undefined,
    };
  }
  if (
    ts.isObjectLiteralElementLike(parent) &&
    ts.isObjectLiteralExpression(parent.parent) &&
    parent.name === token
  ) {
    return {
      token,
      ownerType: checker.getContextualType(parent.parent),
      unionRule: "somePart",
      isShorthand: ts.isShorthandPropertyAssignment(parent),
    };
  }
  return undefined;
}

function hasNewName(
  propertyUse: PropertyUse,
  checker: ts.TypeChecker,
): boolean {
  if (propertyUse.ownerType === undefined) {
    return false;
  }
  const ownerType = checker.getNonNullableType(propertyUse.ownerType);
  const hasProperty = (type: ts.Type): boolean =>
    checker.getPropertyOfType(checker.getApparentType(type), newName) !==
    undefined;
  if (!ownerType.isUnion()) {
    return hasProperty(ownerType);
  }
  switch (propertyUse.unionRule) {
    case "everyPart":
      return ownerType.types.every(hasProperty);
    case "somePart":
      return ownerType.types.some(hasProperty);
  }
}

/** A rename.ts line for the local that `{ old }` names, when this file declares it. */
function localRenameLine(
  propertyUse: PropertyUse,
  checker: ts.TypeChecker,
): string | undefined {
  const parent = propertyUse.token.parent;
  const declaration = ts.isShorthandPropertyAssignment(parent)
    ? checker.getShorthandAssignmentValueSymbol(parent)?.declarations?.[0]
    : parent;
  const sourceFile = propertyUse.token.getSourceFile();
  if (
    declaration === undefined ||
    declaration.getSourceFile() !== sourceFile ||
    !(
      ts.isVariableDeclaration(declaration) ||
      ts.isParameter(declaration) ||
      ts.isBindingElement(declaration)
    )
  ) {
    return undefined;
  }
  const line =
    sourceFile.getLineAndCharacterOfPosition(declaration.name.getStart()).line +
    1;
  return `${relative(root, sourceFile.fileName)}:${line}:${oldName}:${newName}`;
}

/** The innermost node that covers `position`. */
function tokenAt(sourceFile: ts.SourceFile, position: number): ts.Node {
  let innermost: ts.Node = sourceFile;
  const visit = (node: ts.Node): void => {
    if (node.getStart() <= position && position < node.getEnd()) {
      innermost = node;
      ts.forEachChild(node, visit);
    }
  };
  visit(sourceFile);
  return innermost;
}

function located(diagnostic: ts.DiagnosticWithLocation): string {
  const line =
    diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start).line + 1;
  const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, " ");
  return `${relative(root, diagnostic.file.fileName)}:${line} TS${diagnostic.code} ${message.slice(0, 160)}`;
}

const configFile = ts.readConfigFile(
  join(root, "tsconfig.json"),
  ts.sys.readFile,
);
const parsed = ts.parseJsonConfigFileContent(configFile.config, ts.sys, root);
const projectFiles = new Set(parsed.fileNames);

let rewrittenCount = 0;
const changedFiles = new Set<string>();
const localRenameLines = new Set<string>();
// A rewrite can uncover further rejected uses (the checker reports one
// excess property per object literal), so check again until a pass
// rewrites nothing.
for (;;) {
  const program = ts.createProgram(parsed.fileNames, parsed.options);
  const checker = program.getTypeChecker();
  const rejectedUses = new Map<ts.SourceFile, PropertyUse[]>();
  const unrewrittenUses: ts.DiagnosticWithLocation[] = [];
  const otherErrors: ts.DiagnosticWithLocation[] = [];
  for (const diagnostic of ts.getPreEmitDiagnostics(program)) {
    if (
      diagnostic.file === undefined ||
      diagnostic.start === undefined ||
      !projectFiles.has(diagnostic.file.fileName)
    ) {
      continue;
    }
    const locatedDiagnostic = diagnostic as ts.DiagnosticWithLocation;
    const token = tokenAt(diagnostic.file, diagnostic.start);
    if (
      !UNKNOWN_PROPERTY_CODES.has(diagnostic.code) ||
      !ts.isIdentifier(token) ||
      token.text !== oldName
    ) {
      otherErrors.push(locatedDiagnostic);
      continue;
    }
    const propertyUse = propertyUseAt(token, checker);
    if (propertyUse === undefined || !hasNewName(propertyUse, checker)) {
      unrewrittenUses.push(locatedDiagnostic);
      continue;
    }
    rejectedUses.set(diagnostic.file, [
      ...(rejectedUses.get(diagnostic.file) ?? []),
      propertyUse,
    ]);
  }

  if (rejectedUses.size === 0) {
    console.log(
      `${rewrittenCount} use(s) of ${oldName} rewritten to ${newName} in ${changedFiles.size} file(s)`,
    );
    if (localRenameLines.size > 0) {
      console.log(`\nrename.ts lines for the locals still named ${oldName}:`);
      [...localRenameLines].sort().forEach((line) => console.log(line));
    }
    if (unrewrittenUses.length > 0) {
      console.log(
        `\n${unrewrittenUses.length} rejected use(s) of ${oldName} left: the type there has no ${newName}`,
      );
      unrewrittenUses.forEach((diagnostic) => console.log(located(diagnostic)));
    }
    if (otherErrors.length > 0) {
      console.log(`\n${otherErrors.length} other type error(s)`);
      otherErrors.forEach((diagnostic) => console.log(located(diagnostic)));
    }
    process.exitCode = unrewrittenUses.length + otherErrors.length > 0 ? 1 : 0;
    break;
  }

  for (const [sourceFile, propertyUses] of rejectedUses) {
    // The checker can report one token twice; rewrite from the end of the
    // file so earlier positions stay valid.
    const usesByStart = new Map(
      propertyUses.map((propertyUse) => [
        propertyUse.token.getStart(),
        propertyUse,
      ]),
    );
    let text = readFileSync(sourceFile.fileName, "utf8");
    for (const start of [...usesByStart.keys()].sort((a, b) => b - a)) {
      const propertyUse = usesByStart.get(start)!;
      if (propertyUse.isShorthand) {
        const renameLine = localRenameLine(propertyUse, checker);
        if (renameLine !== undefined) {
          localRenameLines.add(renameLine);
        }
      }
      text =
        text.slice(0, start) +
        (propertyUse.isShorthand ? `${newName}: ${oldName}` : newName) +
        text.slice(propertyUse.token.getEnd());
      rewrittenCount += 1;
    }
    writeFileSync(sourceFile.fileName, text);
    changedFiles.add(sourceFile.fileName);
  }
}
