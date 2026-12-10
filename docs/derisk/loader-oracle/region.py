"""Extract a code region around a literal from a claude binary, and normalize minified identifiers.
usage: region.py <binary> <literal> <before> <after> <out>"""

import sys, re, subprocess


def offsets(binary: str, literal: str) -> list[int]:
  out = subprocess.run(
    ["grep", "-boaF", literal, binary], capture_output=True, env={"LC_ALL": "C"}
  ).stdout.decode()
  return [int(l.split(":")[0]) for l in out.splitlines()]


def normalize(code: str) -> str:
  # Identifiers that are minifier output: short names. Keep keywords, property names after '.', and strings.
  kw = set(
    "let const var function return if else for while of in new typeof void switch case default break continue class extends super this throw try catch finally async await yield null true false delete instanceof".split()
  )
  parts = re.split(r'("(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`)', code)
  out = []
  for i, p in enumerate(parts):
    if i % 2:
      out.append(p)
      continue
    out.append(
      re.sub(
        r"(?<![.\w$])([A-Za-z_$][\w$]{0,4})(?![\w$])(?!\s*:(?!:))",
        lambda m: m.group(1) if m.group(1) in kw else "ID",
        p,
      )
    )
  s = "".join(out)
  return re.sub(r"([;{}])", r"\1\n", s)


if __name__ == "__main__":
  binary, literal, before, after, dest = sys.argv[1:6]
  offs = [o for o in offsets(binary, literal) if o > 300_000_000]
  start = offs[0] - int(before)
  with open(binary, "rb") as f:
    f.seek(start)
    code = f.read(int(before) + int(after)).decode("utf8", "replace")
  open(dest, "w").write(normalize(code))
  open(dest + ".raw", "w").write(code)
  print(dest, offs[:4])
