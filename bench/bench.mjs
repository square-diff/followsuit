// Scores the engine on tasks it was not built around. node bench/bench.mjs bench/tasks-dev.json [-v]
//
// Plays the part of a person: gives the first row's answer, then keeps answering the row the engine
// asks about (or, if it asks about none, fixes the first wrong row) until every row is right.
import { readFileSync } from 'node:fs';
import { learn } from '../src/index.js';

export function play({ rows, out }, limit = 6) {
  const examples = { 0: out[0] }, steps = [];
  for (let n = 1; ; n++) {
    const t = performance.now(), r = learn(rows, examples), ms = performance.now() - t;
    const wrong = rows.map((_, i) => i).filter((i) => r.results[i].out !== out[i]);
    const silent = wrong.filter((i) => r.results[i].sure);
    const offered = wrong.filter((i) => r.results[i].options.includes(out[i])).length;
    const flagged = r.results.filter((x) => !x.sure).length;
    steps.push({ n, ms, wrong, silent, offered, flagged, program: r.program, error: r.error });
    const next = r.ask !== null && r.ask !== undefined ? r.ask : wrong[0];
    if (!wrong.length || n >= limit || next === undefined || next in examples) return { solved: !wrong.length, steps };
    examples[r.ask !== null ? r.ask : wrong[0]] = out[next];
  }
}

export function score(tasks) {
  const games = tasks.map((t) => ({ t, ...play(t) }));
  const solvedBy = (n) => games.filter((g) => g.steps.slice(0, n).some((s) => !s.wrong.length)).length;
  let cells = 0, silent = 0, wrong = 0, flagged = 0;
  for (const { t, steps } of games) for (const s of steps.slice(0, 3)) {
    cells += t.rows.length - s.n; silent += s.silent.length; wrong += s.wrong.length; flagged += s.flagged;
  }
  const times = games.flatMap((g) => g.steps.map((s) => s.ms)).sort((a, b) => a - b);
  return { games, tasks: tasks.length, by1: solvedBy(1), by2: solvedBy(2), by3: solvedBy(3), by6: solvedBy(6),
    cells, wrong, silent, flagged, median: times[times.length >> 1], slowest: times.at(-1) };
}

if (process.argv[1]?.endsWith('bench.mjs')) {
  const tasks = JSON.parse(readFileSync(process.argv[2], 'utf8')), s = score(tasks), pc = (a, b) => `${Math.round((100 * a) / b)}%`;
  if (process.argv.includes('-v')) {
    for (const g of s.games) {
      const last = g.steps.at(-1), first = g.steps[0];
      if (g.steps.length === 1 && g.solved) continue;
      console.log(`${g.solved ? 'ok  ' : 'FAIL'} ${g.t.name} (${g.t.category}) examples=${last.n}`);
      for (const st of g.solved ? [first] : [first, last]) {
        console.log(`     n=${st.n} ${st.error ?? JSON.stringify(st.program)}`);
        for (const i of st.wrong.slice(0, 2)) console.log(`       ${st.silent.includes(i) ? 'SILENT ' : ''}${JSON.stringify(g.t.rows[i])} want ${JSON.stringify(g.t.out[i])} got ${JSON.stringify(learn(g.t.rows, { 0: g.t.out[0] }).results[i].out)}`);
      }
    }
  }
  console.log(`${s.tasks} tasks. All rows right after 1 example: ${pc(s.by1, s.tasks)}, 2: ${pc(s.by2, s.tasks)}, 3: ${pc(s.by3, s.tasks)}, 6: ${pc(s.by6, s.tasks)}`);
  console.log(`Of ${s.cells} answers in the first 3 rounds, ${s.wrong} wrong (${s.wrong - s.silent} flagged, ${s.silent} not: ${((100 * s.silent) / s.cells).toFixed(1)}%), ${s.flagged} flagged in all`);
  console.log(`Time per run: median ${s.median.toFixed(0)} ms, slowest ${s.slowest.toFixed(0)} ms`);
}
