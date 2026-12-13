# Code transformation scripts

Small tools that scan or change the code through the TypeScript compiler
API, so that an agent or a person can make a wide mechanical change
without editing text by pattern. They read `tsconfig.json` (src, tests and
scripts) and run from the repo root.

The point for review: a wide rename is reviewed as its list, not as its
diff. The author commits the hand-written changes and the list. The
reviewer reads both and applies the list.

## rename.ts

    node scripts/code-transformation/rename.ts renames.txt
    npm run fmt

Each line of the list is `<file>:<line or *>:<old name>:<new name>`. The
line number is that of the declaration; `*` takes every declaration of the
name in the file. The rename follows the symbol into every file that uses
it. Line numbers stay valid through a list, because a rename never adds or
removes a line; run `npm run fmt` after the whole list.

A line is skipped when the new name is already in scope where the symbol
is used. Give that symbol another name.

Not renamed: comments and test names that mention the old name. Search
for them afterwards.

Declarations it finds: variables, parameters, destructured names,
functions, type aliases, interfaces and properties. Two limits:

- A use behind a barrel that re-exports the symbol keeps the old name
  (the barrel gets `newName as oldName`). Rename those importers by hand.
- A property rename spreads to same-named properties of every type
  TypeScript relates to it through a union. For a name several types
  share (`uuid`), use rename-property-uses.ts.

## rename-property-uses.ts

    node scripts/code-transformation/rename-property-uses.ts <old> <new>
    npm run fmt

For renaming a property whose name other types also use. Start from a
tree that type-checks. Rename the declaration by hand, then run the
script: it rewrites each use of the old name that the type checker now
rejects. A same-named property of another type still type-checks, so it
stays. The list a reviewer applies is the hand edit plus the command.

A use is rewritten only where the type it belongs to has the new name:

- `value.old` and `{ old: local } = value`: every part of a union type
  must have the new name.
- `{ old: … }` in an object literal: one part of the expected type must.

`{ old }`, as a shorthand property or a destructured name, becomes
`{ new: old }`. The property is renamed and the local keeps its name,
because a local is a separate symbol with its own scope to check. The
script prints a rename.ts line for each such local; pass the ones you
want to rename.ts.

It then prints what is left and exits 1 if any type error remains:

- Rejected uses of the old name it did not rewrite, because the type
  there has no property of the new name.
- Other type errors. An object literal built without an expected type
  (`const pair = { old, message }`, passed on later) fails where it is
  used, not at the property. Fix those by hand and run the script again.

Not renamed: string keys (`value["old"]`, `Pick<T, "old">`), comments,
test names, and JSON or text that tests compare against.

## short-names.ts

    node scripts/code-transformation/short-names.ts

Lists declarations with a one- or two-letter name outside the conventions
the repo keeps (the list is at the top of the file, with what each means).
Its output lines start with `<file>:<line>`, the form rename.ts takes.
It exits 1 when it lists any, and `npm run ready` runs it.

## public-type-tags.ts

    node scripts/code-transformation/public-type-tags.ts

Lists the barrel type exports tagged `/** @public */` (the tag that tells
knip an unimported export is deliberate) that no untagged export of the
same barrel reaches through its signature. Such a type is not part of
what a caller sees: remove it from the barrel. It runs in
`npm run presubmit` and exits 1 when it lists anything.

## exported-function-names.ts

    node scripts/code-transformation/exported-function-names.ts

Lists each top-level function, in product code, tests and scripts, that
has the name of a function another file exports. Such a function is a
copy of the exported one (import it) or a different thing (rename it; the
output lines start with `<file>:<line>`, the form rename.ts takes).
Functions no file exports may share a name. It runs in
`npm run presubmit` and exits 1 when it lists anything.

## Writing another one

- A scan that needs only syntax (names, shapes of declarations) parses
  each file with `ts.createSourceFile`, as short-names.ts does.
- A question about symbols ("every use of interface X outside tests and
  import statements") needs the language service that rename.ts builds:
  `service.findReferences(file, position)` returns each use, and the node
  at a use says whether it sits in an import.
- A question about what a declaration exposes ("which types does this
  function's signature name") needs a `ts.Program` and its type checker,
  as public-type-tags.ts builds: `checker.getSymbolAtLocation` resolves a
  name through imports and re-exports to its declaration.
- A script that edits text edits at the positions the parser gives
  (`node.getStart()`, `node.getEnd()`), never where a search for the name
  matches: `TextView` also matches inside `plainTextView`. Run
  `npm run check` after a script's edits and before any auto-fixer
  (`knip --fix`, `eslint --fix`): a fixer run on a file that no longer
  parses removes exports that are in use.
