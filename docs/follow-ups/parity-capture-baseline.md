# A baseline for the parity capture

`node scripts/tui-parity/capture.ts` writes each scenario's clauctl
rendering to scripts/tui-parity/out/, which is git-ignored. A spec whose
success criterion is "the transcript scenarios are unchanged" therefore
has nothing to compare against: the run overwrites the previous output.

What was done by hand for task 190b (2026-12-05,
docs/specs/presentation-policy/elements-as-data/step-6a-subscribe-with-history.md,
WORK LOG):

1. `git archive HEAD | tar -x -C <scratch>`, symlink `node_modules` into
   it, and copy the working tree's `scripts/tui-parity/out` there (the
   claude-side captures live only in that directory).
2. Run `capture.ts` in the scratch copy and in the working tree.
3. `cmp` each scenario's `.clauctl.txt` and `.clauctl.ansi` between the
   two `out` directories.

Proposed: `capture.ts --baseline <ref>` does these steps and reports the
scenarios whose clauctl rendering differs from the ref's.

Open questions:

- Whether exporting the ref (step 1) is the right way to render old
  code, or whether the baseline renderings should be checked in and
  compared like the SDK captures.
- Which scenarios it covers: 190b compared the ten transcript scenarios
  only, not the dialog ones.
