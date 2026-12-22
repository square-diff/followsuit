# followsuit

Show it one, it does the rest. **[Try it in your browser](https://square-diff.github.io/followsuit/)**

You have a list of anything: names, dates, log lines, prices, file names, spreadsheet rows. Type what **one** row should become. followsuit works out the rule, does every other row, and asks you about the rows that could go two ways.

```
$ followsuit names.txt "Smith, A."

Not sure about 1 line. Line 3: Cy B. Lee
  1  Lee, C.
  2  B, C.
  number, or type the right answer (Enter = 1, Ctrl-D = stop asking): 1

Rule:
    the last word
  + the fixed text “, ”
  + the first character of the text
  + the fixed text “.”
Smith, A.
Jones, B.
Lee, C.
Ray, D.
```

No AI model, no network and no account. The rule is a small program, so the same input always gives the same output, you can read it in plain English, and you can take it with you as Python or JavaScript.

## Use it in the browser

Open **[square-diff.github.io/followsuit](https://square-diff.github.io/followsuit/)**, or download `docs/index.html`: it is one file and works offline. Paste a list, copy cells from a spreadsheet, or drop in a CSV. Your data stays on the page: its security policy blocks every network request.

## Use it in the terminal

You need Node.js 22 or newer. There are no other dependencies.

```bash
npm install -g https://github.com/square-diff/followsuit/archive/refs/heads/main.tar.gz
```

| To do this | Run |
|---|---|
| Change every line of a file | `followsuit names.txt "Smith, A."` |
| Give more than one example | `followsuit names.txt "Smith, A." 3="Lee, C."` |
| Use it in a pipe | `git log --oneline \| followsuit "what line 1 should become"` |
| Keep only some lines | `followsuit app.log "disk full" 2= --drop-blank` |
| Add a column to a CSV | `followsuit orders.csv 7.50 --as total` |
| Rename files | `followsuit rename *.jpg --to "beach-001.jpg"` |
| Put the last rename back | `followsuit undo` |
| Get the rule as a program | `followsuit names.txt "Smith, A." --code py > names.py` |
| Save a rule, use it later | `--save rule.json`, then `--use rule.json` |
| Stop a script if anything is unsure | `--strict` |

Renaming shows the full list and asks first. It refuses if two files would get the same name or an existing file would be overwritten. `undo` also cleans up after a rename that was cut off halfway.

## Use it in code

```js
import { learn, toPython } from 'followsuit';

const { results, ask, program } = learn(['Ann Smith', 'Bob Jones', 'Cy B. Lee'], { 0: 'Smith' });
results[1]; // { out: 'Jones', sure: true, options: [], given: false }
results[2]; // { out: 'Lee', sure: false, options: ['Lee', 'B', …], given: false }
ask;        // 2, the row whose answer would teach it the most
toPython(program);
```

## What it can learn

- **Picking out text:** words, numbers, emails, links, IP addresses, codes, sentences, text in brackets or between tags, anything before, after or between separators.
- **Changing it:** letter case, initials, cutting to a length, `snake_case` and `camelCase`, leading zeros, swapped or removed words, reordered or sorted items.
- **Dates and times:** read in the common formats, written in any, with weekdays, quarters, days between and days added.
- **Numbers:** rounding, thousands commas, totals, column arithmetic, percentages, discounts and tax, unit conversions, and factors it works out from your examples.
- **Different rules for different rows:** “if it contains ERROR”, “if there is no middle name”, “if it is under 50”, “if this column is more than that one”.

## How often is it right?

Often enough to save you work, not often enough to skip looking. On 80 mixed tasks it had never been tuned on, answering only the rows it asked about:

| Examples given | Tasks with every row right |
|---|---|
| 1 | 40% |
| 2 | 63% |
| 3 | 78% |
| 6 | 84% |

Over the first three examples, 8% of its answers were wrong **without** being marked as unsure. Four out of five wrong answers were marked. A typical answer takes 20 ms.

An AI agent wrote the tasks without seeing how the engine works, and each has about 8 rows. Your data will differ. Run `npm run bench` to repeat the measurement.

## What it can't do

- Guess a category it has not seen. For grades A to D it needs an example of each.
- Learn facts that are not in the row, such as which country a city is in.
- Learn from a row of more than 4,000 characters. It still converts rows that long.
- Read month names in languages other than English.
- Be certain. “Sure” means that every plausible rule it found agrees, not that the answer is what you meant. Look over the results before you rely on them.

## How it works

1. **Collect parts.** It tries thousands of ways to get a snippet out of the example row and keeps those that show up in your answer.
2. **Spell the answer.** It lays parts and fixed text end to end so that they spell every example at once, and keeps the 24 most plausible ways. Simple parts cost little, and typed-out text that could have been copied costs a lot. Rows without examples count too: a part that fails on them is a worse guess.
3. **Split if it must.** If no single recipe fits, it groups the examples and looks for a condition that separates them.
4. **Vote.** The surviving programs run on every row. Where they disagree, it asks. It also marks rows its examples say little about, such as a number between two known limits.

The idea comes from research on programming by example, best known from Flash Fill in Excel. `src/synth.js` is the search, `src/ops.js` the operations and `src/index.js` the conditions and the voting.

## Develop

```bash
npm test
```

This packs `docs/index.html`, then tests the engine, the command line, the exports and the page. It needs `python3`, and Chrome for the page tests. The export tests run hundreds of programs in the app, in Python and in JavaScript and compare every answer.

`npm run bench` scores the 80 tasks above. Tune on `bench/tasks-dev.json` and `bench/tasks-dev2.json` instead, so that the score stays honest.

MIT licence.
