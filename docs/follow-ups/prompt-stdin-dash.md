# Bug: `clauctl prompt -` sends a literal "-" instead of reading stdin

## Repro (2026-10-20)

```bash
clauctl prompt -t <id> - <<'EOF'
long multi-line brief...
EOF
```

The agent receives the one-character turn `-` and replies "Your message came
through as just '-'". The heredoc is silently discarded and the command exits 0.

## Why it matters

`pictl prompt` accepts `<message|->` and reads stdin for `-`
(`~/git/geraschenko/pictl/src/core/rpc-commands.ts`, `stringArg("Message",
"message|-")`). The reviewer skill (`~/.claude/skills/reviewer/SKILL.md`)
teaches the heredoc form and says clauctl has "almost exactly the same
interface", so agents carry the pattern over. The failure is silent: a
background prompt finishes successfully, and the caller only notices on
reading the reply. The workaround, `clauctl prompt -t <id> "$(cat file)"`,
works but is easy to miss.

## Current state

- `clauctl prompt -h` documents the argument as `<text>` ("Turn text"); there
  is no stdin form.
- Argument definition: `src/commands/prompt.ts`.

## Decided

- Anton wants this fixed (not just documented).

## Open

- Match pictl exactly (`<text|->`, `-` reads all of stdin)? This is the
  presumed fix, but confirm the form with Anton.
- Should an empty stdin be an error rather than an empty turn?
- Check whether other clauctl commands that take text have the same gap.
