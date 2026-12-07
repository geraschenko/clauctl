/**
 * Checks the `@public` tags on barrel type exports (AGENTS.md,
 * Verification). A tag tells knip that a type nothing imports is exported
 * by design; this script holds each tag to one reason: the type appears
 * in the signature of something the same barrel exports untagged, so a
 * caller may need its name. knip keeps the other half: an untagged export
 * is one that another directory imports. Read-only. See README.md. Usage:
 *   node scripts/code-transformation/public-type-tags.ts
 * Each output line: <barrel>:<line>:<type>, for a tagged type that no
 * untagged export's signature reaches. Exit 1 when there is one.
 *
 * A signature is what a caller sees: parameter and return types, a
 * type's whole body, a variable's annotation, a class's non-private
 * members; never a function body. Reaching is transitive.
 */
import { join, relative } from "node:path";
import ts from "typescript";

const root = process.cwd();

const configPath = join(root, "tsconfig.json");
const config = ts.readConfigFile(configPath, ts.sys.readFile);
const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, root);
const program = ts.createProgram(parsed.fileNames, parsed.options);
const checker = program.getTypeChecker();

function declaredSymbol(symbol: ts.Symbol): ts.Symbol {
  return symbol.flags & ts.SymbolFlags.Alias
    ? checker.getAliasedSymbol(symbol)
    : symbol;
}

function isPrivateMember(node: ts.Node): boolean {
  return (
    ts.isClassElement(node) &&
    ts.canHaveModifiers(node) &&
    (ts.getModifiers(node) ?? []).some(
      (modifier) => modifier.kind === ts.SyntaxKind.PrivateKeyword,
    )
  );
}

/** The symbol a type position names: `Foo`, `typeof foo`, `extends Foo`. */
function namedSymbol(node: ts.Node): ts.Symbol | undefined {
  if (ts.isTypeReferenceNode(node)) {
    return checker.getSymbolAtLocation(node.typeName);
  }
  if (ts.isTypeQueryNode(node)) {
    return checker.getSymbolAtLocation(node.exprName);
  }
  if (ts.isExpressionWithTypeArguments(node)) {
    return checker.getSymbolAtLocation(node.expression);
  }
  return undefined;
}

/** Adds to `reached` every symbol the signatures under `node` name, and
 *  what those symbols' own signatures name. */
function reachSignature(node: ts.Node, reached: Set<ts.Symbol>): void {
  if (ts.isBlock(node) || isPrivateMember(node)) return;
  if (ts.isVariableDeclaration(node) || ts.isPropertyDeclaration(node)) {
    // An initializer is a body, except a function's, whose signature is
    // the variable's when it has no annotation.
    const initializer = node.initializer;
    if (node.type !== undefined) {
      reachSignature(node.type, reached);
    } else if (
      initializer !== undefined &&
      (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer))
    ) {
      reachSignature(initializer, reached);
    }
    return;
  }
  const symbol = namedSymbol(node);
  if (symbol !== undefined) reachSymbol(symbol, reached);
  ts.forEachChild(node, (child) => reachSignature(child, reached));
}

function reachSymbol(symbol: ts.Symbol, reached: Set<ts.Symbol>): void {
  const declared = declaredSymbol(symbol);
  if (reached.has(declared)) return;
  reached.add(declared);
  for (const declaration of declared.declarations ?? []) {
    if (!declaration.getSourceFile().fileName.includes("node_modules")) {
      reachSignature(declaration, reached);
    }
  }
}

interface BarrelExport {
  readonly specifier: ts.ExportSpecifier;
  readonly symbol: ts.Symbol;
  readonly isTagged: boolean;
}

function barrelExports(barrel: ts.SourceFile): BarrelExport[] {
  const text = barrel.getFullText();
  const hasTag = (node: ts.Node): boolean =>
    text.slice(node.getFullStart(), node.getStart()).includes("@public");
  return barrel.statements.flatMap((statement) => {
    if (
      !ts.isExportDeclaration(statement) ||
      statement.exportClause === undefined ||
      !ts.isNamedExports(statement.exportClause)
    ) {
      return [];
    }
    return statement.exportClause.elements.flatMap((specifier) => {
      const symbol = checker.getSymbolAtLocation(specifier.name);
      return symbol === undefined
        ? []
        : [
            {
              specifier,
              symbol: declaredSymbol(symbol),
              isTagged: hasTag(specifier) || hasTag(statement),
            },
          ];
    });
  });
}

function isType(symbol: ts.Symbol): boolean {
  return (symbol.flags & ts.SymbolFlags.Type) !== 0;
}

let unreachedCount = 0;
for (const sourceFile of program.getSourceFiles()) {
  if (!sourceFile.fileName.endsWith("/index.ts")) continue;
  if (sourceFile.fileName.includes("node_modules")) continue;
  const exports = barrelExports(sourceFile);
  const reached = new Set<ts.Symbol>();
  for (const untagged of exports.filter((each) => !each.isTagged)) {
    reachSymbol(untagged.symbol, reached);
  }
  for (const tagged of exports.filter((each) => each.isTagged)) {
    if (!isType(tagged.symbol) || reached.has(tagged.symbol)) continue;
    const { line } = sourceFile.getLineAndCharacterOfPosition(
      tagged.specifier.name.getStart(),
    );
    console.log(
      `${relative(root, sourceFile.fileName)}:${line + 1}:${tagged.specifier.name.text}`,
    );
    unreachedCount += 1;
  }
}
process.exit(unreachedCount === 0 ? 0 : 1);
