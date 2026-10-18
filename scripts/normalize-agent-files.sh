#!/usr/bin/env bash
# normalize-agent-files.sh — keep AGENTS.md / CLAUDE.md in sync across a tree.
#
# Policy (per directory that contains either file):
#   AGENTS.md, no CLAUDE.md          -> create relative symlink CLAUDE.md -> AGENTS.md
#   AGENTS.md + CLAUDE.md symlink    -> ok if it resolves to AGENTS.md, else error
#   AGENTS.md + CLAUDE.md real file  -> must contain a top-level "@AGENTS.md" import
#                                       (see --import-policy)
#   CLAUDE.md real file, no AGENTS.md-> rename to AGENTS.md, then symlink
#   CLAUDE.md symlink, no AGENTS.md  -> dangling / points outside; error
#
# --fix changes only the working tree (mv, ln): staging is the user's. Git
# detects a rename when the user stages both paths.
#
# Exit status: 0 clean, 1 problems remain, 2 usage error.

set -euo pipefail

MODE=check              # check | fix
ROOT=.
IMPORT_POLICY=warn      # required | warn | off
USE_GIT=auto            # auto | on | off
PRUNE_DEFAULT=(.git node_modules target dist build vendor .venv .direnv .jj .worktrees .claude)
PRUNE=("${PRUNE_DEFAULT[@]}")

usage() {
  cat <<'EOF'
usage: normalize-agent-files.sh [options]

  --check                 report problems, change nothing (default)
  --fix                   create symlinks / rename files to satisfy the policy
  --root DIR              tree to walk (default: .)
  --import-policy P       required | warn | off   (default: warn)
                          how to treat a real CLAUDE.md next to AGENTS.md that
                          lacks an "@AGENTS.md" import line
  --exclude NAME          directory name to prune; repeatable, replaces defaults
  --no-git                do not check index modes
  -h, --help              this text
EOF
}

first_exclude=1
while [ $# -gt 0 ]; do
  case "$1" in
    --check) MODE=check ;;
    --fix) MODE=fix ;;
    --root) ROOT=${2:?--root needs a value}; shift ;;
    --import-policy) IMPORT_POLICY=${2:?--import-policy needs a value}; shift ;;
    --exclude)
      if [ $first_exclude -eq 1 ]; then PRUNE=(); first_exclude=0; fi
      PRUNE+=("${2:?--exclude needs a value}"); shift ;;
    --no-git) USE_GIT=off ;;
    -h|--help) usage; exit 0 ;;
    *) echo "unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
  shift
done

case "$IMPORT_POLICY" in required|warn|off) ;; *) echo "bad --import-policy: $IMPORT_POLICY" >&2; exit 2 ;; esac
[ -d "$ROOT" ] || { echo "not a directory: $ROOT" >&2; exit 2; }

if [ "$USE_GIT" = auto ]; then
  if git -C "$ROOT" rev-parse --show-toplevel >/dev/null 2>&1; then USE_GIT=on; else USE_GIT=off; fi
fi

errors=0
warnings=0
changes=0

err()  { printf 'ERROR   %s\n' "$*" >&2; errors=$((errors + 1)); }
warn() { printf 'WARN    %s\n' "$*" >&2; warnings=$((warnings + 1)); }
note() { printf 'FIXED   %s\n' "$*"; changes=$((changes + 1)); }

# Does the file carry a top-level "@AGENTS.md" import, ignoring fenced code
# blocks and backticked mentions? Claude Code's parser skips both.
has_import() {
  awk '
    /^[[:space:]]*(```|~~~)/ { fence = !fence; next }
    fence { next }
    {
      line = $0
      gsub(/`[^`]*`/, "", line)          # drop code spans
      if (line ~ /(^|[^[:alnum:]_./-])@AGENTS\.md([[:space:]]|$)/) { found = 1; exit }
    }
    END { exit(found ? 0 : 1) }
  ' "$1"
}

# Directories to consider: anything holding AGENTS.md or CLAUDE.md.
find_args=("$ROOT")
if [ ${#PRUNE[@]} -gt 0 ]; then
  find_args+=(-type d "(")
  sep=""
  for name in "${PRUNE[@]}"; do
    [ -n "$sep" ] && find_args+=(-o)
    find_args+=(-name "$name")
    sep=x
  done
  find_args+=(")" -prune -o)
fi
find_args+=("(" -name AGENTS.md -o -name CLAUDE.md ")" -print)

dirs=$(find "${find_args[@]}" 2>/dev/null | xargs -r -d '\n' -n1 dirname | sort -u)
[ -n "$dirs" ] || { echo "no AGENTS.md or CLAUDE.md found under $ROOT"; exit 0; }

while IFS= read -r dir; do
  [ -n "$dir" ] || continue
  a="$dir/AGENTS.md"
  c="$dir/CLAUDE.md"

  # pi loads AGENTS.override.md instead of AGENTS.md/CLAUDE.md in that directory,
  # and Claude Code ignores it entirely. Flag the divergence, change nothing.
  [ -e "$dir/AGENTS.override.md" ] && warn "$dir: AGENTS.override.md shadows AGENTS.md for pi but is invisible to Claude Code"
  [ -e "$dir/.claude/CLAUDE.md" ] && [ -e "$a" ] && warn "$dir: .claude/CLAUDE.md and AGENTS.md both present; Claude Code loads both, pi loads only AGENTS.md"

  a_exists=0; [ -e "$a" ] || [ -L "$a" ] && a_exists=1
  c_exists=0; [ -e "$c" ] || [ -L "$c" ] && c_exists=1

  # --- CLAUDE.md only -------------------------------------------------------
  if [ "$a_exists" -eq 0 ]; then
    if [ -L "$c" ]; then
      err "$c: symlink to $(readlink "$c") with no AGENTS.md beside it"
      continue
    fi
    if [ "$MODE" = check ]; then
      err "$c: real file with no AGENTS.md; pi in a parent dir will never see it"
      continue
    fi
    mv "$c" "$a"
    ln -s AGENTS.md "$c"
    note "$dir: CLAUDE.md -> AGENTS.md + symlink"
    continue
  fi

  # --- AGENTS.md exists, CLAUDE.md missing ---------------------------------
  if [ "$c_exists" -eq 0 ]; then
    if [ "$MODE" = check ]; then
      err "$c: missing; Claude Code will not load $a"
      continue
    fi
    ln -s AGENTS.md "$c"
    note "$c: symlink -> AGENTS.md"
    continue
  fi

  # --- both exist -----------------------------------------------------------
  if [ -L "$c" ]; then
    target=$(readlink "$c")
    case "$target" in
      /*) err "$c: absolute symlink ($target); use a relative one" ;;
      AGENTS.md) : ;;
      *)
        if [ "$(readlink -f "$c" 2>/dev/null)" = "$(readlink -f "$a" 2>/dev/null)" ]; then
          warn "$c: resolves to AGENTS.md via '$target'; prefer a plain 'AGENTS.md' target"
        else
          err "$c: symlink points at $target, not AGENTS.md"
        fi ;;
    esac
  else
    # Real CLAUDE.md next to a real AGENTS.md.
    if has_import "$c"; then
      :
    else
      case "$IMPORT_POLICY" in
        required) err "$c: real file next to AGENTS.md without an @AGENTS.md import" ;;
        warn)     warn "$c: real file next to AGENTS.md without an @AGENTS.md import" ;;
        off)      : ;;
      esac
    fi
  fi

  # Symlinks only survive round trips if git stored them as symlinks (mode 120000).
  if [ "$USE_GIT" = on ] && [ -L "$c" ]; then
    mode=$(git -C "$dir" ls-files -s -- CLAUDE.md 2>/dev/null | awk '{print $1}')
    if [ -n "$mode" ] && [ "$mode" != 120000 ]; then
      err "$c: tracked as mode $mode, not a symlink (core.symlinks=false somewhere?)"
    fi
  fi
done <<<"$dirs"

printf '\n%s: %d error(s), %d warning(s), %d change(s)\n' "$MODE" "$errors" "$warnings" "$changes"
[ "$errors" -eq 0 ] || exit 1
exit 0
