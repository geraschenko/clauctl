"""Archives the session loader's source from a claude binary, one statement per line (as .txt: the spans are fragments, not parseable JavaScript).
usage: python3 extract-source.py <binary> <out-dir>
Each region is found by a literal that survives minification, so it can be rerun on
another readable version; the byte spans are generous on both sides."""

import re, subprocess, sys
from pathlib import Path

# name: (literal, bytes before, bytes after, which occurrence past the string table)
REGIONS: dict[str, tuple[str, int, int, int]] = {
  "1-relink-2-walk-3-expansion": ("tengu_relink_walk_broken", 900, 13500, 0),
  "tail-row-predicates-and-timestamp-fallback": ("function Jri(", 1200, 2500, 0),
  "file-reader-finish-and-leaf-selection": (
    "tengu_transcript_ends_on_file_snapshot",
    14700,
    9000,
    0,
  ),
  "4-resume-sanitizer-caller": ("not_continued_rewind_anchor", 11500, 3000, 0),
  "4-unresolved-tool-use-filter": ("outTrailingUnresolvedToolUseIds", 6000, 3000, 5),
}


def offsets(binary: str, literal: str) -> list[int]:
  out = subprocess.run(
    ["grep", "-boaF", literal, binary], capture_output=True, env={"LC_ALL": "C"}
  ).stdout.decode()
  return [
    int(line.split(":")[0])
    for line in out.splitlines()
    if int(line.split(":")[0]) > 300_000_000
  ]


def main(binary: str, out_dir: str) -> None:
  Path(out_dir).mkdir(parents=True, exist_ok=True)
  for name, (literal, before, after, occurrence) in REGIONS.items():
    found = offsets(binary, literal)
    if len(found) <= occurrence:
      print(
        f"{name}: literal {literal!r} has {len(found)} occurrences, wanted #{occurrence}"
      )
      continue
    with open(binary, "rb") as source:
      source.seek(found[occurrence] - before)
      code = source.read(before + after).decode("utf8", "replace")
    Path(out_dir, f"{name}.txt").write_text(re.sub(r"([;{}])", r"\1\n", code))
    print(f"{name}: offset {found[occurrence]}, {len(code)} bytes")


if __name__ == "__main__":
  main(sys.argv[1], sys.argv[2])
