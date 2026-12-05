# Docs

Each kind of doc answers one question. Put a fact in the kind that owns
its question, and link to it from the others.

| Kind                         | Question it answers                                    | Lifespan                   |
| ---------------------------- | ------------------------------------------------------ | -------------------------- |
| `glossary.md`                | What does this word mean, and which words do we avoid? | living                     |
| top-level docs (`*.md` here) | How does this part work now, and why this way?         | living                     |
| `specs/`                     | What did one piece of work decide and do?              | history once it is closed  |
| `follow-ups/`                | What work is known and not started?                    | deleted when a spec starts |
| `derisk/`                    | What did an experiment on Claude Code or the SDK show? | history                    |

- The glossary owns each definition. A top-level doc explains the
  mechanism. It may define a term again where its reader needs it, in
  words that agree with the glossary.
- A closed spec is history. Nothing keeps it true, so check a claim from
  one against the code or a top-level doc.
- When a spec closes, move each decision that still holds, with its
  reason, to where its reader will look: a comment at the code, or the
  top-level doc for that part.

## The glossary

`glossary.md` is one file for the whole repo, grouped by area under
headings. A term is used across directories, and a report or a doc has no
directory, so there is one place to look a word up.

Change it in the same change as the code or doc that needs it:

- **A new concept gets a name.** Add the term when a design names it,
  before the name spreads.
- **A rename.** Change the term, and move the old word to _Avoid_.
- **A second word for one concept**, found in review or while reading.
  Pick one and list the other under _Avoid_.
- **A definition the code no longer matches.** Fix the definition.

How to write an entry:

- The term in bold, then one or two sentences that say what the thing
  is, not what it does or how it works. Name the type or function that
  carries it. Link the top-level doc that explains the mechanism from the
  group's heading.
- Bold every other glossary term the definition uses, so the sentence
  shows how the two relate.
- An `_Avoid_:` line with the words people do use for it and should not.
  Leave it out when there are none. A word that means something broader
  is not a synonym: say in the definition how the two differ.
- Check the definition against the code and the top-level doc. Do not
  write one from memory.
- Only clauctl's own concepts. A general programming term, or a term the
  SDK or Claude Code defines and we use unchanged, stays out.

## Tables

`npm run fmt` aligns every column of a markdown table, so one long cell
rewrites every row and two branches that touch the table conflict. Put
`<!-- dprint-ignore -->` on the line above a table whose rows may grow
past 80 characters; the formatter then leaves it alone. Under the
directive, do not pad cells to align the columns: an edit then changes
only its own row.
