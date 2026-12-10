"""Token-level diff of one code region in two claude binaries, minified identifiers ignored.
usage: tokdiff.py <old-binary> <new-binary> <literal> <before> <after> [occurrence]
Writes <literal>.<old|new>.js (raw source) and prints each changed run with context."""

import sys, re, subprocess, difflib

KW = set(
  "let const var function return if else for while of in new typeof void switch case default break continue class extends super this throw try catch finally async await yield null true false delete instanceof".split()
)
TOKEN = re.compile(
  r'"(?:[^"\\\n]|\\.)*"|\'(?:[^\'\\\n]|\\.)*\'|[A-Za-z_$][\w$]*|\d[\w.]*|\s+|.', re.S
)


def region(binary: str, literal: str, before: int, after: int, occurrence: int) -> str:
  out = subprocess.run(
    ["grep", "-boaF", literal, binary], capture_output=True, env={"LC_ALL": "C"}
  ).stdout.decode()
  offs = [
    int(l.split(":")[0]) for l in out.splitlines() if int(l.split(":")[0]) > 300_000_000
  ]
  with open(binary, "rb") as f:
    f.seek(offs[occurrence] - before)
    return f.read(before + after).decode("utf8", "replace")


def tokens(code: str) -> tuple[list[str], list[str]]:
  raw = [t for t in TOKEN.findall(code) if not t.isspace()]
  norm = []
  for i, t in enumerate(raw):
    minified = (
      re.fullmatch(r"[A-Za-z_$][\w$]{0,4}", t)
      and t not in KW
      and (i == 0 or raw[i - 1] not in (".", "?."))
      and not (i + 1 < len(raw) and raw[i + 1] == ":" and raw[i - 1] in ("{", ","))
    )
    norm.append("ID" if minified else t)
  return raw, norm


if __name__ == "__main__":
  old, new, literal, before, after = sys.argv[1:6]
  occ = int(sys.argv[6]) if len(sys.argv) > 6 else 0
  codes = [region(b, literal, int(before), int(after), occ) for b in (old, new)]
  for name, code in zip(("old", "new"), codes):
    open(f"{literal}.{name}.js", "w").write(code)
  (ra, na), (rb, nb) = tokens(codes[0]), tokens(codes[1])
  changed = 0
  for tag, a0, a1, b0, b1 in difflib.SequenceMatcher(
    None, na, nb, autojunk=False
  ).get_opcodes():
    if tag == "equal" or a0 < 40 or a1 > len(na) - 40:
      continue
    changed += 1
    print(
      f"--- {tag}\n  old: {''.join(ra[max(0, a0 - 12) : a0])} [[ {''.join(ra[a0:a1])[:600]} ]]\n  new: {''.join(rb[max(0, b0 - 12) : b0])} [[ {''.join(rb[b0:b1])[:600]} ]]"
    )
  print(f"{literal}: {changed} changed runs over {len(na)} tokens")
