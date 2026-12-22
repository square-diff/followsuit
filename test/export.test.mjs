// The exported Python and JavaScript must give the same answers as the app, on real programs and on messy text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkProgram, explain, learn, run, toJS, toPython } from '../src/index.js';
import { CLOCKS, DATES, DATE_PARTS, KINDS, TIME_PARTS } from '../src/ops.js';

const messy = ['', ' ', 'a', '0', 'Ann B. O\u2019Brien-Smith', "don't stop, we're o'neil", 'fooBarHTTPServer2 x_y-z', '\u00c9cole \u00dcber stra\u00dfe na\u00efve', '\u0928\u092e\u0938\u094d\u0924\u0947 \u0926\u0941\u0928\u093f\u092f\u093e 42',
  '\u4f60\u597d\u4e16\u754c 7', '\ud83d\ude00 smile \ud83d\ude00\ud83d\ude80 12', '$1,234,567.005 and -12.5 (3)', '(1,200.50)', '-0.004', '45%', '1e5', '007', '99999999999999999999', '4111111111111111', '345598791904099037', '12345678901234.25', '123456789.123456789', '0.1', '2.675', '1.005',
  '2024-02-29T23:59:58Z', '2023-02-29', '29/02/2024 11:07 pm', '02/29/2024 12:00 AM', '3/4/24', '1/2/60', '5/6/68', '1 Jan 2024', 'Sept 3rd, 2021 at 7:05', '31-Dec-99', '20240131', '1700000000', '1700000000123', '13:61', '25:00', '0001-01-01', '9999-12-31',
  'a@b.co, <x.y+z@d-e.org>; https://ex.com/p?q=1&r=2 10.0.0.1', '<b>Hi</b> <i class="t">you (all)</i> [1] [x y]', 'Tom: "quoted, text" \\ back\\slash', 'tab\there\u00a0nbsp\u3000wide', '  padded  ', 'AB-123 INV_9 1Z99AA10', 'One. Two? Three! v2.0 end.', '\u0391\u03b8\u03ae\u03bd\u03b1 \u041c\u043e\u0441\u043a\u0432\u0430', "it''s \"q\"", 'x'.repeat(300)];

/** Every operation with a spread of settings, plus the programs learned for the benchmark tasks. */
function programs() {
  const T = ['col', 0], N = ['num', ['nth', 'number', 0, T]], out = [T, ['row'], ['const', 'q"\'\\\n\ud83d\ude00\u2028'], ['join', T, ['const', ' ${x} {y} %s\t'], ['col', 1]]];
  for (const k in KINDS) out.push(['nth', k, 0, T], ['nth', k, -2, T], ['strip', k, T], ['each', k, 1, 'upper', '', '', T], ['each', k, 0, 'title', 'reversed', ', ', T], ['each', k, 3, 'sentence', 'sorted', '-', T]);
  for (const s of [' ', ', ', '.', '-', '"', '\\', '\ud83d\ude00']) out.push(['pieces', s, 0, 0, T], ['pieces', s, -1, -1, T], ['pieces', s, 1, -1, T], ['pieces', s, 0, -2, T], ['swap', s, '_', T], ['swap', s, '', T]);
  for (const [i, j] of [[0, 1], [0, 3], [-2, null], [2, null], [1, 4], [0, -2], [-5, -2]]) out.push(['chars', i, j, T]);
  for (const m of ['lower', 'upper', 'title', 'sentence', 'first']) out.push(['recase', m, T]);
  out.push(['each', 'part', 0, 'lower', 'camel', '', T], ['each', 'word', 0, '', 'unique', ' ', T], ['reword', 'Hi', 'Yo', T], ['reword', '7', '', T], ['pad', 5, T], ['pad', 1, T]);
  for (const d of [-1, 0, 2, 6]) for (const c of [true, false]) out.push(['fmt', d, c, N], ['fmt', d, '+', N], ['fmt', d, c, ['num', T]], ['fmt', d, c, ['calc', '*', N, 1.1]], ['fmt', d, c, ['calc', '/', N, 3]], ['fmt', d, c, ['calc', '-', N, 32]], ['fmt', d, c, ['calc', '+', N, ['num', ['col', 1]]]], ['fmt', d, c, ['calc', '/', N, 0]]);
  for (const a of ['sum', 'avg', 'min', 'max', 'count']) out.push(['fmt', 2, false, ['agg', a, T]], ['fmt', -1, false, ['agg', a, ['row']]]);
  for (const s in DATES) {
    for (const p of [...DATE_PARTS, ...TIME_PARTS]) out.push(['date', s, 0, p, T]);
    out.push(['date', s, 1, 'd', T], ['fmt', 0, false, ['when', s, 0, T]], ['fmt', -1, false, ['calc', '-', ['when', s, 0, T], ['when', s, -1, T]]]);
    for (const p of DATE_PARTS) out.push(['day', p, ['calc', '+', ['when', s, 0, T], 45]]);
  }
  for (const s of CLOCKS) out.push(['clock', s, N], ['clock', s, ['calc', '+', ['when', 'time', 0, T], 125]]);
  const conds = [['is', 'a', null], ['has', 'n', null], ['starts', 'A', null], ['ends', '.', null], ['blank', null, null], ['under', 5, null], ['over', 5, null], ['split', ',', 2], ['above', 1, null], ...Object.keys(KINDS).map((k) => ['count', k, 1])];
  for (const c of conds) out.push(['if', [[[...c, 0], ['const', 'yes']]], ['const', 'no']], ['if', [[[...c, 0], T]], null]);
  return out;
}

const dir = mkdtempSync(join(tmpdir(), 'followsuit-')), rows = messy.map((s, i) => [s, String(i * 7 - 20), String(i + 1)]);

/** Load many generated Python modules in one process and run each on its rows. */
function python(jobs) {
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify(jobs));
  writeFileSync(join(dir, 'go.py'), 'import json, warnings\nwarnings.simplefilter("error")\nout = []\nwith open("jobs.json", encoding="utf-8") as f:\n    jobs = json.load(f)\nfor code, rows in jobs:\n    space = {"__name__": "x"}\n    exec(compile(code, "x", "exec"), space)\n' +
    '    n = space["transform"].__code__.co_argcount\n    out.append([space["transform"](*r[:n]) for r in rows])\nwith open("out.json", "w") as f:\n    json.dump(out, f)\n');
  execFileSync('python3', ['go.py'], { cwd: dir });
  return JSON.parse(readFileSync(join(dir, 'out.json'), 'utf8'));
}
async function js(jobs) {
  const file = join(dir, `all${Math.random()}.mjs`), out = [];
  for (const [i, [code, list]] of jobs.entries()) {
    writeFileSync(file + i + '.mjs', code);
    const { transform } = await import(pathToFileURL(file + i + '.mjs'));
    out.push(list.map((r) => transform(...r.slice(0, transform.length))));
  }
  return out;
}
const columns = ['some text', 'class'];

test('every operation gives the same answer in the app, in Python and in JavaScript', async () => {
  const list = programs(), want = list.map((p) => rows.map((r) => run(p, r)));
  for (const p of list) { assert.ok(checkProgram(p), JSON.stringify(p)); assert.ok(explain(p, { columns }).every((s) => s.parts.every((x) => !/undefined|null|NaN|\[object/.test(x))), JSON.stringify(explain(p, { columns }))); }
  const py = python(list.map((p) => [toPython(p, { columns }), rows])), node = await js(list.map((p) => [toJS(p, { columns }), rows]));
  list.forEach((p, i) => {
    rows.forEach((r, k) => {
      assert.equal(py[i][k], want[i][k], `Python ${JSON.stringify(p)} on ${JSON.stringify(r)}`);
      assert.equal(node[i][k], want[i][k], `JavaScript ${JSON.stringify(p)} on ${JSON.stringify(r)}`);
    });
  });
});

test('programs learned from the benchmark tasks export exactly', async () => {
  const tasks = JSON.parse(readFileSync(new URL('../bench/tasks-dev.json', import.meta.url), 'utf8'));
  const jobs = [], want = [];
  for (const t of tasks) {
    const r = learn(t.rows, { 0: t.out[0], 1: t.out[1], 2: t.out[2] });
    if (!r.program) continue;
    const cells = t.rows.map((x, i) => [...[x].flat(), String(i + 1)]), names = cells[0].slice(0, -1).map((_, i) => `col ${i}`);
    assert.ok(checkProgram(JSON.parse(JSON.stringify(r.program))));
    jobs.push([toPython(r.program, { columns: names }), toJS(r.program, { columns: names }), cells]);
    want.push(cells.map((c) => run(r.program, c)));
  }
  assert.ok(jobs.length > 70);
  assert.deepEqual(python(jobs.map(([p, , c]) => [p, c])), want);
  assert.deepEqual(await js(jobs.map(([, j, c]) => [j, c])), want);
});

test('a saved rule that is not a real program is refused', () => {
  const T = ['col', 0];
  for (const bad of [null, 5, 'x', [], ['nope'], ['constructor', 'x'], ['const', 5], ['nth', '__proto__', 0, T], ['nth', 'word', 1.5, T], ['pieces', '', 0, 0, T], ['fmt', 2, false, T], ['fmt', 2, 'x);evil(', ['num', T]],
    ['date', 'ymd', 0, 'evil', T], ['join'], ['if', [[['is', 'a', null, 'x'], T]], null], ['if', [[['evil', 'a', null, 0], T]], null], ['calc', '+', ['num', T], 1], ['nth', 'word', 0, T, T], ['pad', 1e9, T]]) assert.equal(checkProgram(bad), false, JSON.stringify(bad));
});
