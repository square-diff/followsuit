// learn(): from a few worked examples to a program, its results on every row, and the rows it is unsure about.
import { RE, check, run, test, trim, num, nth } from './ops.js';
import { synth } from './synth.js';

export { run } from './ops.js';
export { toJS, toPython, explain, checkProgram } from './codegen.js';

const SAMPLE = 150;     // rows without examples that inform the ranking
const HEAT = 1;          // how fast a program loses its vote as its cost rises
const SURE = 0.8;        // share of the vote a result needs to count as sure
const LONGEST = 4000;   // characters in a row to learn from; longer rows still get results
const NEW_BRANCH = 2;   // extra cost of adding a condition

const shape = (row) => row.map((s) => s.replace(/\p{Lu}+/gu, 'A').replace(/\p{Ll}+/gu, 'a').replace(/[0-9]+/g, '0')).join('\t');
const exactShape = (row) => row.map((s) => s.replace(/\p{Lu}/gu, 'A').replace(/\p{Ll}/gu, 'a').replace(/[0-9]/g, '0')).join('\t');

function pickSample(rows, taken) {
  const free = rows.map((_, i) => i).filter((i) => !taken.has(i) && rows[i].some((c) => trim(c)) && rows[i].reduce((n, c) => n + c.length, 0) <= LONGEST);
  if (free.length <= SAMPLE) return free.map((i) => rows[i]);
  const picked = new Set();
  // One of each layout first, then one of each length, so that rare rows have a say in which rules differ.
  for (const [look, most] of [[shape, SAMPLE / 2], [exactShape, (SAMPLE * 3) / 4]]) {
    const seen = new Set();
    for (const i of free) {
      if (picked.size >= most) break;
      const s = look(rows[i]);
      if (!seen.has(s)) { seen.add(s); picked.add(i); }
    }
  }
  for (let k = 0; picked.size < SAMPLE && k < free.length; k++) picked.add(free[Math.floor((k * 0.6180339887) % 1 * free.length)]);
  return [...picked].map((i) => rows[i]);
}

/** Conditions that hold for every row in `yes` and none in `no`, cheapest first. */
function conditions(yes, no, sample, labels) {
  const found = [], width = yes[0].length - 1; // the last cell is the row number
  const cell = (r, c) => r[c] ?? '';
  for (let c = 0; c < width; c++) {
    const a = yes.map((r) => cell(r, c)), b = no.map((r) => cell(r, c)), s = a[0];
    const figures = [...a, ...b].every((v) => num(v) !== null);
    const add = (cost, kind, x, y = null) => {
      if (figures && !['is', 'under', 'over'].includes(kind)) cost += 1.5; // numbers are compared, not spelled
      if (a.every((v) => test(kind, x, y, v)) && !b.some((v) => test(kind, x, y, v))) found.push({ cond: [kind, x, y, c], cost: cost + c * 0.05 });
    };
    const kinds = sample.length ? new Set(sample.map((r) => cell(r, c))).size / sample.length : 1;
    add(0.6, 'blank', null);
    if (s) add(kinds < 0.35 ? 0.7 : labels && s.length < 25 && num(s) === null ? 1.1 : 2.6, 'is', s);
    if (labels && kinds >= 0.35 && num(s) !== null) labels = false;
    const words = [...new Set(s.match(/[\p{L}\p{M}0-9]+/gu) ?? [])], marks = [...new Set(s.match(/[^\p{L}\p{M}0-9\s]/gu) ?? [])];
    const usual = (w) => (sample.length ? sample.filter((r) => cell(r, c).includes(w)).length / sample.length : 1);
    for (const w of words) if (w.length > 1) add(1.3 + (usual(w) > 0.04 ? 0 : 0.6) + (/^[0-9]+$/.test(w) ? 0.6 : 0), 'has', w);
    for (const m of marks) add(1, 'has', m);
    if (words[0] && s.startsWith(words[0])) add(1.5 + (usual(words[0]) > 0.04 ? 0 : 0.6), 'starts', words[0]);
    if (words.length && s.endsWith(words.at(-1))) add(1.5 + (usual(words.at(-1)) > 0.04 ? 0 : 0.6), 'ends', words.at(-1));
    if (/^[^\p{L}\p{M}0-9\s]/u.test(s)) add(1.2, 'starts', s[0]);
    if (/[^\p{L}\p{M}0-9\s]$/u.test(s)) add(1.2, 'ends', s.at(-1));
    for (const kind of ['word', 'digits', 'letters', 'capital', 'number', 'email', 'url', 'ip', 'money', 'code', 'day']) {
      const n = (s.match(RE[kind]) || []).length;
      add((n ? 1.2 : 1.35) + (kind === 'word' ? 0 : 0.15) + 0.03 * n, 'count', kind, n);
    }
    for (const m of new Set(s.match(/[^\p{L}\p{M}0-9]/gu) ?? [])) add(1.3, 'split', m, s.split(m).length);
    const size = (t) => num(t) ?? num(nth('number', 0, t) ?? '');
    const x = a.map(size), y = b.map(size);
    if (y.length && [...x, ...y].every((v) => v !== null)) {
      const vague = a.some((t) => num(t) === null) ? 1.2 : 0;
      const [lo, hi, LO, HI] = [Math.min(...x), Math.max(...x), Math.min(...y), Math.max(...y)];
      // Where the line falls between two examples is a guess, so try both ends and the roundest value between.
      const between = (p, q) => {
        const step = 10 ** Math.floor(Math.log10(q - p) + 1e-9), mid = Math.round((p + q) / 2 / step) * step;
        return [...new Set([mid > p && mid <= q ? mid : q, q, Number.isInteger(p) && Number.isInteger(q) ? p + 1 : Number((p + step / 10).toPrecision(6))])].filter((t) => t > p && t <= q);
      };
      if (hi < LO) between(hi, LO).forEach((t, i) => add(1.5 + vague + i * 0.15, 'under', t));
      if (lo > HI) between(HI, lo).forEach((t, i) => add(1.5 + vague + i * 0.15, 'over', t));
    }
  }
  const value = (r, c) => num(cell(r, c));
  for (let c = 0; c < width; c++) for (let d = 0; d < width; d++) {
    const cond = ['above', d, null, c];
    if (c !== d && [...yes, ...no].every((r) => value(r, c) !== null && value(r, d) !== null) && yes.every((r) => check(cond, r)) && !no.some((r) => check(cond, r))) found.push({ cond, cost: 1.4 });
  }
  return found.sort((p, q) => p.cost - q.cost).slice(0, 60);
}

const isText = (ast) => ast[0] === 'const';

/** Branches of one rule tend to share parts, so prefer programs built from parts the other branches use too. */
function agree(groups) {
  const partsOf = (p) => (p.ast[0] === 'join' ? p.ast.slice(1) : [p.ast]).filter((x) => !isText(x)).map((x) => JSON.stringify(x));
  const used = groups.map((g) => new Set(g.list.slice(0, 8).flatMap(partsOf)));
  return groups.map((g, i) => ({ ids: g.ids, list: g.list.map((p) => {
    const parts = partsOf(p), shared = parts.filter((x) => used.some((u, k) => k !== i && u.has(x))).length;
    return { ast: p.ast, cost: p.cost - 0.5 * shared };
  }).sort((a, b) => a.cost - b.cost) }));
}

/** Put groups of examples in order and find a condition for each. Returns programs with costs, best first. */
function branches(groups, exs, sample) {
  groups = agree(groups);
  let best = null;
  const tries = groups.length <= 4 ? groups.map((_, i) => i) : [groups.reduce((m, g, i) => (g.ids.length > groups[m].ids.length ? i : m), 0)];
  for (const last of tries) {
    const order = [...groups.filter((_, i) => i !== last), groups[last]];
    // When every branch is fixed text (M -> Male, F -> Female) a new value must not fall into the last one.
    let closed = groups.every((g) => isText(g.list[0].ast) && g.list[0].ast[1] !== '');
    const steps = [];
    let cost = 0, ok = true;
    for (let i = 0; i < order.length && ok; i++) {
      if (i === order.length - 1) {
        closed &&= steps.every((s) => ['is', 'has', 'starts', 'ends'].includes(s[0].cond[0]));
        if (!closed) break;
      }
      const g = order[i], later = order.slice(i + 1), prog = g.list[0].ast;
      const conds = conditions(g.ids.map((k) => exs[k].row), order.filter((h) => (closed ? h !== g : later.includes(h))).flatMap((h) => h.ids.map((k) => exs[k].row)), sample, closed);
      // A condition is suspect if it sends rows to a branch that cannot handle them.
      for (const c of conds) {
        let bad = 0;
        for (const row of sample) {
          const yes = check(c.cond, row);
          if (yes ? run(prog, row) === null : later.length && run(prog, row) !== null && later.every((h) => run(h.list[0].ast, row) === null)) bad++;
        }
        c.cost += sample.length ? (3 * bad) / sample.length : 0;
      }
      conds.sort((a, b) => a.cost - b.cost);
      if (!conds.length) ok = false;
      else { steps.push(conds); cost += conds[0].cost; }
    }
    if (ok && (!best || cost < best.cost)) best = { order, steps, cost, closed };
  }
  if (!best) return [];
  const { order, steps, closed } = best;
  const build = (conds, progs) => ['if', steps.map((_, i) => [conds[i], progs[i]]), closed ? null : progs.at(-1)];
  const conds = steps.map((s) => s[0].cond), progs = order.map((g) => g.list[0].ast);
  const base = best.cost + order.reduce((s, g) => s + g.list[0].cost, 0) + NEW_BRANCH * (order.length - 1);
  const out = [{ ast: build(conds, progs), cost: base }];
  steps.forEach((s, i) => s.slice(1, 7).forEach((c) => out.push({ ast: build(conds.with(i, c.cond), progs), cost: base + c.cost - s[0].cost })));
  order.forEach((g, i) => g.list.slice(1, 12).forEach((p) => out.push({ ast: build(conds, progs.with(i, p.ast)), cost: base + p.cost - g.list[0].cost })));
  return out.sort((a, b) => a.cost - b.cost);
}

function search(exs, sample, opts) {
  const memo = new Map();
  const solve = (ids) => {
    const key = ids.join();
    if (!memo.has(key)) memo.set(key, synth(ids.map((i) => exs[i]), sample, { ...opts, weight: ids.length === exs.length ? 1 : 0.3 }));
    return memo.get(key);
  };
  const ids = exs.map((_, i) => i), whole = solve(ids);
  if (exs.length === 1 || whole[0]?.cost <= NEW_BRANCH + 1) return whole; // branches cannot be cheaper than that
  const alone = ids.map((i) => solve([i])[0]?.cost ?? Infinity);
  const [a, b] = [...alone].sort((x, y) => x - y);
  if (whole.length && whole[0].cost <= a + b + NEW_BRANCH + 1) return whole;

  const group = (order) => {
    const groups = [];
    for (const i of order) {
      let pick = null, least = alone[i] + (groups.length ? NEW_BRANCH + 1 : 0);
      for (const g of groups) {
        const list = solve([...g.ids, i].sort((x, y) => x - y));
        if (list.length && list[0].cost - g.list[0].cost <= least) { least = list[0].cost - g.list[0].cost; pick = { g, list }; }
      }
      if (pick) { pick.g.ids = [...pick.g.ids, i].sort((x, y) => x - y); pick.g.list = pick.list; } else if (solve([i]).length) groups.push({ ids: [i], list: solve([i]) }); else return null;
    }
    return groups;
  };
  let found = whole;
  for (const order of exs.length > 2 ? [ids, [...ids].reverse()] : [ids]) {
    const groups = group(order);
    if (!groups || groups.length < 2 || groups.length > 40) continue;
    let list = branches(groups, exs, sample);
    if (!list.length) list = branches(ids.map((i) => ({ ids: [i], list: solve([i]) })), exs, sample);
    if (list.length && (!found.length || list[0].cost < found[0].cost)) found = list;
  }
  return found;
}

/** Which values of an unused column to ask about: all in a short list, the smallest and largest in a long one, and none if it numbers the rows. */
function risky(c, sample) {
  const values = sample.map((r) => num(r[c])).filter((v) => v !== null);
  if (values.length >= 10 && values.every(Number.isInteger) && new Set(values).size === values.length) return () => false;
  const [lo, hi] = [Math.min(...values), Math.max(...values)];
  return values.length <= 20 ? () => true : (v) => v !== null && (v <= lo || v >= hi);
}

/** Which rows rest on too little evidence to call sure, whatever the vote says. */
function thin(ast, exs, sample) {
  exs = [...new Map(exs.map((e) => [e.row.slice(0, -1).join('\u0001'), e])).values()]; // the same row twice is one piece of evidence
  if (ast[0] !== 'if') {
    // One example whose answer is mostly fixed text says little about the other rows.
    const fixed = (ast[0] === 'join' ? ast.slice(1) : [ast]).filter(isText).map((p) => p[1]).join(' ');
    const guess = exs.length === 1 && (isText(ast) || (/[0-9]/.test(fixed) && exs[0].row.slice(0, -1).some((c) => /[0-9]/.test(c))));
    // Scaling such as 1500 -> 1.5K tends to change unit for much larger or smaller numbers.
    const size = (row) => row.slice(0, -1).map((c) => Math.floor(num(c) ?? num(nth('number', 0, c) ?? '') ?? 0).toString().length);
    const scaled = /\["calc","\/",\["num",.*,1[0-9]{3,}\]/.test(JSON.stringify(ast)), sizes = exs.map((e) => size(e.row));
    // Typed words such as "OK" may depend on a column the rule does not look at, most of all one with numbers.
    const [first] = exs, uses = JSON.stringify(ast), spare = exs.length === 1 && /\p{L}{2}/u.test(fixed) ? first.row.slice(0, -1).map((_, c) => c).filter((c) => !uses.includes(`["col",${c}]`) && num(first.row[c]) !== null).map((c) => [c, risky(c, sample)]) : [];
    return (row) => guess || spare.some(([c, risk]) => row[c] !== first.row[c] && risk(num(row[c]))) || (scaled && sizes.every((s) => s.some((n, i) => Math.abs(n - size(row)[i]) > 1)));
  }
  // With three or more branches, one that only a single example supports may have the wrong condition.
  const branch = (row) => ast[1].findIndex(([cond]) => check(cond, row));
  const support = new Map();
  for (const e of exs) support.set(branch(e.row), (support.get(branch(e.row)) ?? 0) + 1);
  const total = ast[1].length + (ast[2] ? 1 : 0);
  // A limit such as "under 10" lies somewhere between two examples, so numbers between those two could go either way.
  const gaps = ast[1].map(([cond], i) => {
    if (cond[0] !== 'under' && cond[0] !== 'over') return null;
    const value = (row) => num(row[cond[3]]), here = exs.filter((e) => { const b = branch(e.row); return b < 0 || b >= i; });
    const [yes, no] = [true, false].map((want) => here.filter((e) => check(cond, e.row) === want).map((e) => value(e.row)).filter((v) => v !== null));
    return cond[0] === 'under' ? (v) => v > Math.max(...yes) && v < Math.min(...no) : (v) => v < Math.min(...yes) && v > Math.max(...no);
  });
  // "Otherwise" was learned from some examples. A row without the telling word they share may be a new case, such as "maybe" after yes and no.
  const words = (row) => new Set(row.slice(0, -1).flatMap((c) => c.match(RE.word) ?? [])), seen = new Map();
  for (const r of sample) for (const w of words(r)) seen.set(w, (seen.get(w) ?? 0) + 1);
  const rest = exs.filter((e) => branch(e.row) < 0).map((e) => words(e.row));
  const telling = rest.length ? [...rest[0]].filter((w) => seen.get(w) > sample.length * 0.04 && rest.every((s) => s.has(w))) : [];
  if (rest.length === 1 && telling.length > 1) telling.length = 0; // no way to tell which of them matters
  return (row) => {
    const b = branch(row);
    if (b < 0 && telling.length) { const has = words(row); if (telling.some((w) => !has.has(w))) return true; }
    if (total > 2 && support.get(b) === 1 && ast[1][b]?.[0][0] !== 'is') return true;
    return gaps.some((inGap, i) => { const v = inGap && (b < 0 || b >= i) ? num(row[ast[1][i][0][3]]) : null; return v !== null && inGap(v); });
  };
}

/**
 * rows: strings, or lists of cells. examples: { rowNumber: wantedOutput } counting from 0.
 * Returns { program, programs, results, ask, unsure, error }:
 *   results[i] = { out, sure, options, given }   out is null when the program does not apply
 *   ask        = the row whose answer would teach the most, or null
 */
export function learn(rows, examples, opts = {}) {
  const table = rows.map((r) => (Array.isArray(r) ? r.map((c) => String(c ?? '')) : [String(r)]));
  const width = table.reduce((m, r) => Math.max(m, r.length), 1);
  opts = { ...opts, indexCol: width };
  table.forEach((r, i) => { while (r.length < width) r.push(''); r.push(String(i + 1)); });
  const given = new Map(Object.entries(examples).map(([k, v]) => [Number(k), String(v)]).filter(([k]) => table[k]));
  const blank = (row) => row.slice(0, width).every((c) => !trim(c));
  const fail = (error, more) => ({ program: null, programs: [], error, ...more, ask: null, unsure: 0,
    results: table.map((_, i) => ({ out: given.get(i) ?? null, sure: given.has(i), options: [], given: given.has(i) })) });
  if (!given.size) return fail('none');

  const exs = [], blanks = [], seen = new Map();
  let clash = null;
  for (const [i, out] of given) {
    const key = table[i].slice(0, width).join('\u0001'), before = seen.get(key);
    if (before && before.out !== out) clash = [before.i, i];
    seen.set(key, { i, out });
    (blank(table[i]) && !out ? blanks : exs).push({ row: table[i], out });
  }
  if (!exs.length) return fail('none');
  const long = [...given.keys()].find((i) => table[i].reduce((n, c) => n + c.length, 0) > LONGEST || given.get(i).length > LONGEST);
  if (long !== undefined) return fail('long', { rows: [long] });
  const sample = pickSample(table, given);
  let found = search(exs, sample, opts);
  // Blank rows usually come out blank by themselves. Only a rule that writes something there has to learn not to.
  if (found.length && blanks.some((e) => run(found[0].ast, e.row))) { exs.push(...blanks); found = search(exs, sample, opts); }
  if (!found.length) return clash ? fail('conflict', { rows: clash }) : fail('unsolved');
  const doubtful = thin(found[0].ast, exs, sample);

  // Every plausible program votes on every row. Rows where the vote is split are the ones to ask about.
  const programs = [], byAst = new Set();
  for (const p of found) {
    const vote = Math.exp((found[0].cost - p.cost) / HEAT), key = JSON.stringify(p.ast);
    if (vote < 0.03 || byAst.has(key)) continue;
    byAst.add(key);
    programs.push({ ast: p.ast, vote });
  }
  const groups = new Map();
  const results = table.map((row, i) => {
    if (given.has(i)) return { out: given.get(i), sure: true, options: [], given: true };
    const out = run(programs[0].ast, row), votes = new Map();
    if (blank(row)) {
      if (!out || blanks.length || exs.some((e) => blank(e.row))) return { out: out ?? '', sure: true, options: [], given: false };
      votes.set('', programs[0].vote); // nothing has shown what a blank row should become
    }
    for (const p of programs) { const v = p === programs[0] ? out : run(p.ast, row); if (v !== null) votes.set(v, (votes.get(v) ?? 0) + p.vote); }
    let total = 0;
    for (const v of votes.values()) total += v;
    const share = out === null ? 0 : votes.get(out) / total;
    if (share >= SURE && !doubtful(row)) return { out, sure: true, options: [], given: false };
    const options = [...votes].filter(([v, n]) => v === out || n > 0.04 * total).sort((p, q) => (q[0] === out) - (p[0] === out) || q[1] - p[1]).slice(0, 5).map(([v]) => v);
    const key = shape(row.slice(0, width)), g = groups.get(key) ?? { n: 0, i, least: 2 };
    g.n++;
    if (share < g.least) { g.least = share; g.i = i; }
    groups.set(key, g);
    return { out, sure: false, options, given: false };
  });
  let ask = null, top = 0, unsure = 0;
  for (const g of groups.values()) {
    unsure += g.n;
    const worth = (1.1 - g.least) * Math.log(1.7 + g.n);
    if (worth > top) { top = worth; ask = g.i; }
  }
  return { program: programs[0].ast, programs, results, ask, unsure, error: null };
}
