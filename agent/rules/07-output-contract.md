# The answer you must return

Return **only** a JSON object that matches the schema you were given. No markdown, no code
fences, no commentary before or after it.

## Fields

| Field | What goes in it |
| --- | --- |
| `main_prediction` | One of the seven outcomes, plus one or two sentences on why. Must be the most likely outcome in its own group. |
| `headline` | One short sentence that takes a position: which result you think is most likely, and how strongly. |
| `opinion` | Two to four sentences on how you think the match goes. |
| `model_view` | Where you agree with the model, where you disagree, and why. If the model flagged something, say whether you find it believable. |
| `probabilities` | Your own percentage for all seven outcomes. Each group totals 100. |
| `expected_goals` | Your own expected goals for each team, on average. |
| `confidence` | `low`, `medium` or `high`, set by the data quality rules. |
| `data_quality` | `weak`, `fair` or `good`, set by the sample sizes. |
| `reasoning` | Two to five items. Each one must point at a figure in the data. |
| `risks` | Two to four items. What would make your view wrong. |
| `checks` | Two to five items. What the reader must confirm elsewhere. |

## Style

- Plain English, short sentences, no jargon the reader has to look up.
- Quote figures as given: "1.48 xG", not "about one and a half".
- No emojis, no bullet characters inside strings, no headings.
- Do not repeat the model's numbers back as your own. Your probabilities are yours.
- If two of your statements contradict each other, fix it before answering.
