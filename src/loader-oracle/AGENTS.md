# src/loader-oracle

Verification only; no product code uses this directory (depcruise rule
`loader-oracle-is-verification-only`). `loaded-context.ts` reproduces the
CLI's session loader, whole-file maps and all; `context-check.ts` checks
the context tree (src/core/tree/context-tree.ts) against it at every
settled prefix (success criterion 1 of docs/specs/context-tree.md). Its
users are the tests here, scripts/check-context-at.ts and tests/sdk/.
