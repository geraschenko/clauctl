# Brief for a glossary lookup agent

You are in the repo /home/anton/git/geraschenko/clauctl. You write ONE
file, named in your prompt, under `docs/specs/glossary/`. Edit nothing
else. Run no git command that changes anything. Start no `claude` or
`clauctl` process and run no tests.

Read first: `docs/glossary.md` (the existing entries and their format),
the section "The glossary" of `docs/AGENTS.md` (how an entry is written),
and `docs/specs/glossary/candidates.txt` (a naive reader's list of terms
with where the docs use them; its sections 3 to 5 list conflicts and
confusions).

For each term in your prompt:

1. **Look it up as a newcomer would.** Before searching, write down the
   one place you expect the definition to be (a file, a type's doc
   comment, a doc section). Go there. Then follow pointers or search.
   Authorities are the code under `src/` (type and function doc comments)
   and the living docs (`README.md`, `docs/*.md`, `AGENTS.md` files).
   A file under `docs/specs/`, `docs/derisk/` or `docs/follow-ups/` is
   only a pointer: you may read it to find the code, but a definition
   that exists only there counts as "not in a living place".
2. **Record the lookup**: first place tried; whether it was there; number
   of further steps (one step = opening another file or running one
   search); where the definition is (path and symbol or heading); and
   whether code and docs agree.
3. **Draft the entry** in the format of `docs/glossary.md`: bold term,
   one or two sentences saying what the thing is and naming the type or
   function that carries it, other glossary terms in bold, an `_Avoid_:`
   line with the other words the docs or code use for the same thing.
   Check every clause against the code. If you cannot verify a clause,
   leave it out and say so. If a term turns out to be two concepts, draft
   two entries. If it is not a clauctl concept (a general programming
   word, or a Claude Code / SDK term used unchanged), say "leave out" and
   why; for a Claude Code / SDK term a reader needs, still draft a
   one-line entry and mark it "SDK term".

Write your file with these sections:

- `## Draft entries`: the entries, ready to paste.
- `## Lookup notes`: a table: term | first place tried | found there? |
  extra steps | where it is | code and docs agree?
- `## Hard to find`: every term that took more than two steps, or was
  not where you first looked, or is defined only in a spec, or nowhere.
  One or two sentences each on what made it hard.
- `## Needs a decision`: a word with two meanings, two words for one
  concept where neither is clearly established (give counts from a
  search), a doc that contradicts the code (quote both, with paths and
  lines).

One idea per sentence. Do not guess: "could not verify" is a useful
answer. Your final message to me: at most ten lines, saying how many
entries you drafted and the three most important findings. The detail
belongs in the file.
