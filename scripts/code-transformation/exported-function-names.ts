/**
 * Checks that no top-level function has the name of a function another
 * file exports (AGENTS.md, Code Quality). Such a function is a copy of
 * the exported one, to import instead, or a different thing that needs
 * its own name. Functions no file exports may share a name. Read-only.
 * See README.md. Usage:
 *   node scripts/code-transformation/exported-function-names.ts
 * Each output line: <file>:<line>: <name> is exported by <file>:<line>.
 * Exit 1 when there is one.
 *
 * A function is a top-level `function` declaration or a `const` whose
 * initializer is a function. The files are the ones tsconfig.json
 * includes. A file under `generated/` is read for its exports and never
 * reported: it is edited in the repo it is synced from.
 */
import { readFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";

interface FunctionSite {
  readonly name: string;
  readonly file: string;
  readonly line: number;
  readonly isExported: boolean;
}

function topLevelFunctionSites(file: string, text: string): FunctionSite[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const namesExportedByList = new Set<string>();
  for (const statement of source.statements) {
    if (
      ts.isExportDeclaration(statement) &&
      statement.moduleSpecifier === undefined &&
      statement.exportClause !== undefined &&
      ts.isNamedExports(statement.exportClause)
    ) {
      for (const specifier of statement.exportClause.elements) {
        namesExportedByList.add(
          (specifier.propertyName ?? specifier.name).text,
        );
      }
    }
  }
  const sites: FunctionSite[] = [];
  const addSite = (name: ts.Identifier, statement: ts.Statement): void => {
    const hasExportModifier =
      ts.canHaveModifiers(statement) &&
      (ts.getModifiers(statement) ?? []).some(
        (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword,
      );
    sites.push({
      name: name.text,
      file,
      line: source.getLineAndCharacterOfPosition(name.getStart()).line + 1,
      isExported: hasExportModifier || namesExportedByList.has(name.text),
    });
  };
  for (const statement of source.statements) {
    if (
      ts.isFunctionDeclaration(statement) &&
      statement.name !== undefined &&
      statement.body !== undefined
    ) {
      addSite(statement.name, statement);
    } else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        const initializer = declaration.initializer;
        if (
          ts.isIdentifier(declaration.name) &&
          initializer !== undefined &&
          (ts.isArrowFunction(initializer) ||
            ts.isFunctionExpression(initializer))
        ) {
          addSite(declaration.name, statement);
        }
      }
    }
  }
  return sites;
}

const root = process.cwd();
const configPath = join(root, "tsconfig.json");
const config = ts.readConfigFile(configPath, ts.sys.readFile);
const { fileNames } = ts.parseJsonConfigFileContent(
  config.config,
  ts.sys,
  root,
);

const sites = fileNames
  .filter((path) => !path.endsWith(".d.ts"))
  .flatMap((path) =>
    topLevelFunctionSites(relative(root, path), readFileSync(path, "utf8")),
  );

const exportSitesByName = new Map<string, FunctionSite[]>();
for (const site of sites) {
  if (site.isExported) {
    exportSitesByName.set(site.name, [
      ...(exportSitesByName.get(site.name) ?? []),
      site,
    ]);
  }
}

const findings: string[] = [];
for (const site of sites) {
  if (site.file.split("/").includes("generated")) continue;
  const exportSite = exportSitesByName
    .get(site.name)
    ?.find((candidate) => candidate.file !== site.file);
  if (exportSite !== undefined) {
    findings.push(
      `${site.file}:${site.line}: ${site.name} is exported by ${exportSite.file}:${exportSite.line}`,
    );
  }
}

for (const finding of findings) console.log(finding);
if (findings.length > 0) {
  console.log(
    `\n${findings.length} function(s) named like a function another file exports. Import the exported one, or rename the one that is a different thing.`,
  );
  process.exit(1);
}
