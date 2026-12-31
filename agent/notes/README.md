# Notes: how the agent learns from settled matches

`rules/` is what the agent is told on every request. This folder is where new lessons are
written down **before** they are trusted enough to become a rule.

## The loop

1. A prediction is saved, the match is played, the result is recorded.
2. Compare what the tool said with what happened: the probability it quoted, the price that was
   typed, the scoreline.
3. Write a note in this folder using `_template.md`. One note per lesson, not per match.
4. When the **same** lesson has been observed at least three times and cannot be explained by
   chance, promote it: add a short paragraph to the relevant file in `../rules/` and link the
   notes that support it.
5. Delete or archive the notes once they are promoted, so this folder stays readable.

## What counts as a lesson

A lesson is a statement about the tool's behaviour that would change how the agent reasons:

- "In this league the model reads draws about 2 points low." (worth promoting after 3+ seasons)
- "The Over 2.5 market is where the model's edge is largest." (needs a sample count)
- "When both teams have under 6 games the model's favourite wins less often than quoted."

A single match is **not** a lesson. "The model said 1-2 and it finished 3-2" is noise: the model
got the result right and the exact score wrong, which happens most of the time even for a good
model.

## What does not belong here

- Opinions about teams, managers or players. The agent must never use them.
- Raw match dumps. Link to the ledger instead.
- Anything that would make the agent invent facts it was not given.
