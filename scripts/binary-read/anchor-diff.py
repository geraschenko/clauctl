"""Compare the code around binary anchors between two Claude Code binaries.

A binary anchor is a literal string a comment cites so that a reader can
grep the CLI binary for the code the comment transcribes (the comments in
src/core/api-messages/, src/loader-oracle/). An anchor that still matches
says nothing about the code around it, so a bump diffs that code.

Works only on binaries that hold readable JavaScript: up to 2.1.337. From
2.1.339 the binary is compiled ahead of time and holds no source
(docs/follow-ups/sdk-checks-without-binary-source.md).

Usage (run with `python3 -I`):
  anchor-diff.py diff OLD_BINARY NEW_BINARY ANCHOR [ANCHOR...]
      For each anchor, print the fragments that changed in the code around
      it, with minified names replaced by `_`. No output under an anchor's
      heading means no change.
  anchor-diff.py cited BINARY SOURCE_FILE [SOURCE_FILE...]
      List every backticked string in a comment that mentions "anchor",
      with how often it occurs in BINARY. Exit 1 when a string that
      directly follows the word "anchor" occurs nowhere: the comment then
      points at no code.
"""

import difflib
import mmap
import re
import sys

# Normalized characters compared on each side of an anchor.
RADIUS = 900
# Minified names are short; property names after `.` and quoted strings stay.
MINIFIED_NAME = re.compile(r'(?<![\w$."\'`-])[A-Za-z_$][\w$]{0,3}(?![\w$"\'`-])')


def normalized(code: bytes) -> str:
  return MINIFIED_NAME.sub("_", code.decode("utf8", "replace")).replace("\n", "\\n")


def offsets(binary: mmap.mmap, anchor: bytes) -> list[int]:
  found: list[int] = []
  at = binary.find(anchor)
  while at != -1:
    found.append(at)
    at = binary.find(anchor, at + 1)
  return found


def slices(binary: mmap.mmap, anchor: bytes) -> list[str]:
  """The distinct normalized slices around `anchor` (a binary may hold a
  bundle more than once)."""
  distinct: list[str] = []
  for at in offsets(binary, anchor):
    before = normalized(binary[max(0, at - 4 * RADIUS) : at])[-RADIUS:]
    after = normalized(binary[at : at + 4 * RADIUS])[:RADIUS]
    if before + after not in distinct:
      distinct.append(before + after)
  return distinct


def print_changes(old: str, new: str) -> None:
  matcher = difflib.SequenceMatcher(None, old, new, autojunk=False)
  for tag, old_start, old_end, new_start, new_end in matcher.get_opcodes():
    if tag == "equal":
      continue
    context = old[max(0, old_start - 60) : old_start]
    print(
      f"   …{context}[-{old[old_start:old_end][:300]}-]"
      f"{{+{new[new_start:new_end][:300]}+}}"
    )


def diff(old_path: str, new_path: str, anchors: list[str]) -> int:
  with open(old_path, "rb") as old_file, open(new_path, "rb") as new_file:
    old_binary = mmap.mmap(old_file.fileno(), 0, access=mmap.ACCESS_READ)
    new_binary = mmap.mmap(new_file.fileno(), 0, access=mmap.ACCESS_READ)
    for anchor in anchors:
      old_slices = slices(old_binary, anchor.encode())
      new_slices = slices(new_binary, anchor.encode())
      print(f"== {anchor}  old: {len(old_slices)}  new: {len(new_slices)}")
      for new_slice in new_slices:
        if new_slice in old_slices or not old_slices:
          continue
        closest = max(
          old_slices,
          key=lambda old_slice: difflib.SequenceMatcher(
            None, old_slice, new_slice, autojunk=False
          ).ratio(),
        )
        print_changes(closest, new_slice)
  return 0


def cited(binary_path: str, source_paths: list[str]) -> int:
  missing = 0
  with open(binary_path, "rb") as binary_file:
    binary = mmap.mmap(binary_file.fileno(), 0, access=mmap.ACCESS_READ)
    for source_path in source_paths:
      source = open(source_path, encoding="utf8").read()
      # Comment text with the line prefixes removed, so that a
      # string wrapped over two comment lines stays whole.
      for comment in re.findall(r"/\*.*?\*/|(?://[^\n]*\n\s*)+", source, re.S):
        if "anchor" not in comment:
          continue
        text = re.sub(r"\n\s*(?:\*|//) ?", " ", comment)
        for match in re.finditer(r"`([^`]+)`", text):
          count = len(offsets(binary, match.group(1).encode()))
          follows_anchor = re.search(
            r"anchors?:?\s*(?:the\s+)?$", text[: match.start()]
          )
          if count == 0 and follows_anchor:
            missing += 1
          flag = "  <-- MISSING" if count == 0 and follows_anchor else ""
          print(f"{count:3}  {source_path}  {match.group(1)}{flag}")
  return 1 if missing else 0


def main(argv: list[str]) -> int:
  if len(argv) >= 5 and argv[1] == "diff":
    return diff(argv[2], argv[3], argv[4:])
  if len(argv) >= 4 and argv[1] == "cited":
    return cited(argv[2], argv[3:])
  print(__doc__, file=sys.stderr)
  return 2


if __name__ == "__main__":
  sys.exit(main(sys.argv))
