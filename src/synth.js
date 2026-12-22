// Finds the programs that turn every example's input into its output, cheapest (most plausible) first.
//
// 1. Collect candidate parts: every way we know to get a snippet from the row that also shows up in the output.
// 2. Lay parts and fixed text end to end so they spell every example's output at once (dynamic programming).
// 3. Rank by cost. Cost also looks at the rows without examples: a part that fails there is a worse guess.
import { KINDS, RE, DATES, DATE_RE, DATE_PARTS, TIME_PARTS, CLOCKS, at, nth, pieces, chars, recase, each, swap, reword, strip, pad, num, calc, agg, fmt, date, when, day, clock, numbers } from './ops.js';

const KEEP = 24;        // programs kept per position
const MAX_BASES = 260;  // snippets that get taken apart a second time
const MAX_REACH = 12;   // furthest item counted from either end

// Unit conversions people use without writing the factor down: inches, miles, pounds, feet, ounces, gallons, and 16 px to a rem.
const FACTORS = [2.54, 0.3937008, 1.609344, 0.6213712, 0.4535924, 2.204623, 0.3048, 3.28084, 28.34952, 0.03527396, 3.785412, 0.2641721];

const isLetter = (c) => /[\p{L}\p{M}]/u.test(c ?? ''), isDigit = (c) => /[0-9]/.test(c ?? '');
const splitsRun = (a, b) => (isLetter(a) && isLetter(b)) || (isDigit(a) && isDigit(b));
const shapeOf = (s) => (typeof s === 'number' ? '0' : s).replace(/[\p{Lu}]+/gu, 'A').replace(/[\p{Ll}]+/gu, 'a').replace(/[0-9]+/g, '0');
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A candidate: how to compute it (ast), its value on each example (ex) and, on demand, on the sample rows (sm). */
class Cand {
  constructor(ast, cost, ex, base, f) { Object.assign(this, { ast, cost, ex, base, f }); }
  get sm() {
    const v = this.base.sm.map((x) => (x === null ? null : this.f(x)));
    Object.defineProperty(this, 'sm', { value: v });
    return v;
  }
  /** Apply f to this candidate's values; undefined if it fails on any example. */
  then(ast, cost, f) {
    const ex = [];
    for (const x of this.ex) { const v = f(x); if (v === null || v === '') return undefined; ex.push(v); }
    return new Cand(ast, cost, ex, this, f);
  }
}

/** Separators worth splitting on: punctuation, and label-like text such as "ip=" that most rows share. */
function separators(col, sample) {
  const [first, ...rest] = col.ex, found = new Map();
  const add = (s, cost) => {
    if (rest.every((x) => x.includes(s)) && !(found.get(s) <= cost)) found.set(s, cost);
  };
  for (const m of first.matchAll(/[^\p{L}\p{M}0-9]+/gu)) {
    for (const c of m[0]) add(c, 0.1);
    if (m[0].length > 1 && m[0].length < 5) add(m[0], 0.15);
  }
  const common = (s) => !sample.length || sample.filter((x) => x?.includes(s)).length >= sample.length * 0.6;
  let labels = 0;
  for (const m of first.matchAll(/ ?[\p{L}_]{2,}(?:[=:] ?["']?|["']: ?["']?| )/gu)) {
    if (labels < 30 && common(m[0])) { add(m[0], 0.35); labels++; }
  }
  return [...found];
}

/** Every item and every split of a candidate. */
function takeApart(c, seps, step, out) {
  const push = (x) => x && out.push(x);
  const wrap = (op) => [...op, c.ast];
  for (const kind in KINDS) {
    if (KINDS[kind][3] === undefined) continue;
    const n = Math.min(...c.ex.map((s) => s.match(RE[kind])?.length ?? 0));
    if (!n) continue;
    const price = c.cost + 1 + step + KINDS[kind][3];
    for (let k = 0; k < Math.min(n, MAX_REACH); k++) {
      push(c.then(wrap(['nth', kind, k]), price + 0.15 * k, (s) => nth(kind, k, s)));
      push(c.then(wrap(['nth', kind, -1 - k]), price + 0.05 + 0.2 * k, (s) => nth(kind, -1 - k, s)));
    }
  }
  for (const [sep, price] of seps) {
    const n = Math.min(...c.ex.map((s) => s.split(sep).length));
    if (n < 2) continue;
    const cut = (i, j, cost) => push(c.then(wrap(['pieces', sep, i, j]), c.cost + 1 + step + price + cost, (s) => pieces(sep, i, j, s)));
    for (let k = 0; k < Math.min(n, MAX_REACH); k++) {
      cut(k, k, 0.15 * k);
      cut(-1 - k, -1 - k, 0.05 + 0.2 * k);
      if (k) {
        cut(0, k, 0.15 + 0.15 * k); cut(-1 - k, -1, 0.15 + 0.2 * k);
        cut(k, -1, 0.1 + 0.15 * k); cut(0, -1 - k, (sep === '.' ? -0.2 : 0.1) + 0.15 * k); // file names: drop only the last .ext
      }
    }
  }
}

/** Keep the cheapest of the candidates that agree on the examples and on every sample row. */
function distinct(cands, cap = Infinity) {
  const best = new Map();
  for (const c of cands.sort((a, b) => a.cost - b.cost)) {
    if (best.size >= cap) break;
    const key = c.ex.join('\u0001') + '\u0002' + c.sm.join('\u0001');
    if (!best.has(key)) best.set(key, c);
  }
  return [...best.values()];
}

/** The plainest number inside [lo, hi], so 2.54 is preferred to 2.5400371. */
function plainest(lo, hi) {
  for (let d = 0; d <= 8; d++) {
    const x = Number(((lo + hi) / 2).toFixed(d));
    if (x >= lo && x <= hi) return x;
  }
  return null;
}

function numberParts(texts, whole, rowCand, outs, out) {
  const times = timeNumbers(whole);
  shiftParts(times, texts, outs, out);
  const spots = outs.map((o) => [...o.matchAll(RE.number)].map((m) => m[0]));
  if (spots.some((s) => !s.length)) return;
  const formats = new Set();
  for (const s of spots[0]) {
    const [int, frac] = s.replace('-', '').split('.');
    if (int.length > 1 && int[0] === '0') continue;
    const commas = int.includes(',');
    formats.add(JSON.stringify([frac ? frac.length : 0, commas]));
    if (int.length < 4) formats.add(JSON.stringify([frac ? frac.length : 0, true])); // no way to tell yet
    if (spots.flat().some((x) => (x.split('.')[1] ?? '').length !== (frac ?? '').length)) formats.add(JSON.stringify([-1, commas]));
  }
  const styles = [...formats].map((f) => JSON.parse(f));
  if (outs.every((o) => /(?<![0-9])[-+][0-9]/.test(o)) && outs.some((o) => /\+[0-9]/.test(o))) for (const [d] of [...styles]) styles.push([d, '+']);
  const signed = outs.map((o) => [...o.matchAll(/[-+][0-9]+(?:\.[0-9]+)?/g)].map((m) => m[0]));
  const show = (c, price, unit) => {
    if (!c || c.ex.some((x) => x === null)) return;
    for (const [d, commas] of styles) {
      const f = c.then(['fmt', d, commas, c.ast], price + (d < 0 ? 0.15 : 0.1) + (commas ? 0.35 : 0), (x) => fmt(d, commas, x));
      if (!f || !f.ex.every((v, i) => (commas === '+' ? signed : spots)[i].includes(v))) continue;
      // Rounded to a digit or two, an answer fits almost any change of unit, so it proves little.
      if (unit && f.ex.some((v, i) => Math.abs(Number(v.replace(/,/g, '')) - c.ex[i]) > 1e-9)) f.cost += Math.max(0, 3 - f.ex.join('').replace(/[^0-9]|(?<![1-9].*)0/g, '').length);
      out.push(f);
    }
  };
  const seen = new Set(), nums = [];
  for (const c of texts) {
    const n = c.then(['num', c.ast], c.cost, num);
    if (!n) continue;
    const key = n.ex.join() + '|' + n.sm.join();
    if (!seen.has(key)) { seen.add(key); nums.push(n); }
  }
  for (const n of nums) {
    show(n, n.cost + 0.7);
    const by = (op, k, price) => show(n.then(['calc', op, n.ast, k], n.cost, (x) => calc(op, x, k)) ?? { ex: [null] }, n.cost + price, op !== '+' && op !== '-');
    for (const k of [100, 1000, 1e6, 1e9, 60, 3600, 1024, 1048576]) { by('*', k, k === 60 || k === 1024 ? 2.6 : 2.2); by('/', k, 2.2); }
    if (n.ex.some((x) => x < 0)) by('*', -1, 1.5);
    by('/', 16, 2.6);
    for (const k of FACTORS) by('*', k, 2.3);
    for (const [one, x, two, y] of [['-', 32, '/', 1.8], ['*', 1.8, '+', 32]]) { // Fahrenheit and Celsius
      const a = n.then(['calc', one, n.ast, x], n.cost, (v) => calc(one, v, x)), b = a?.then(['calc', two, a.ast, y], n.cost, (v) => calc(two, v, y));
      if (b) show(b, n.cost + 2.6);
    }
    // Work out an unknown factor or offset, allowing for the rounding in the example.
    if (new Set(n.ex).size > 1) {
      for (let s = 0; s < Math.min(spots[0].length, 4); s++) {
        let f = [-Infinity, Infinity], o = [-Infinity, Infinity];
        n.ex.forEach((x, i) => {
          const y = spots[i][s] === undefined ? NaN : Number(spots[i][s].replace(/,/g, ''));
          const slack = 0.5 * 10 ** -(spots[i][s]?.split('.')[1]?.length ?? 0);
          const r = [(y - slack) / x, (y + slack) / x].sort((a, b) => a - b);
          f = [Math.max(f[0], r[0]), Math.min(f[1], r[1])];
          o = [Math.max(o[0], y - slack - x), Math.min(o[1], y + slack - x)];
        });
        const times = f[0] <= f[1] ? plainest(...f) : null, plus = o[0] <= o[1] ? plainest(...o) : null;
        const digits = (x) => 0.35 * String(Math.abs(x)).replace(/[.]|0+$/g, '').length;
        if (times && times !== 1) {
          by('*', times, 2.2 + digits(times));
          // Rounded examples leave the factor uncertain; let the extremes vote so affected rows get flagged.
          if (f[1] - f[0] > 1e-9) for (const edge of f) by('*', Number(edge.toPrecision(7)), 3 + digits(times));
        }
        if (plus) by(plus < 0 ? '-' : '+', Math.abs(plus), 2.2 + digits(plus));
      }
    }
  }
  // Digits such as 007 are more likely a code than a quantity.
  for (const n of nums) if (n.base?.ex.some((s) => /^0[0-9]/.test(s))) n.cost += 1;
  const few = [...nums].sort((a, b) => a.cost - b.cost).slice(0, 14);
  const pair = (a, op, b) => {
    const ex = a.ex.map((x, i) => calc(op, x, b.ex[i]));
    if (ex.some((x) => x === null)) return null;
    const c = new Cand(['calc', op, a.ast, b.ast], a.cost + b.cost, ex);
    Object.defineProperty(c, 'sm', { get: () => a.sm.map((x, i) => calc(op, x, b.sm[i])) });
    return c;
  };
  const clocks = (c, price) => {
    if (c && c.ex.every((x) => x >= 0 && x < 1e6)) for (const style of CLOCKS) {
      if (style === 'HH:MM' && !c.ex.every((x) => x < 1440)) continue;
      const v = c.then(['clock', style, c.ast], price + (style.length < 3 ? 0.4 : 0), (x) => clock(style, x));
      if (v) out.push(v);
    }
  };
  for (const n of few) clocks(n, n.cost + 1.6);
  const percent = outs.every((o) => /[0-9]%/.test(o));
  for (const a of times) for (const b of times) {
    const d = a !== b && a.kind === b.kind && pair(a, '-', b);
    if (d) { show(d, d.cost + 1); show(d.then(['calc', '+', d.ast, 1], d.cost, (x) => x + 1), d.cost + 1.4); /* counting both ends */ if (a.kind === 'time') clocks(d, d.cost + 1); }
  }
  if (percent) for (const a of few) for (const b of few) {
    const r = a !== b && pair(a, '/', b), p = r && r.then(['calc', '*', r.ast, 100], r.cost, (x) => calc('*', x, 100));
    if (!p) continue;
    show(p, r.cost + 1.7);
    const g = p.then(['calc', '-', p.ast, 100], r.cost, (x) => calc('-', x, 100)); // growth from b to a
    if (g) show(g, r.cost + 2);
  }
  for (const a of few) for (const b of few) {
    if (a === b) continue;
    for (const op of ['*', '-', '+', '/']) {
      if ((op === '*' || op === '+') && few.indexOf(a) > few.indexOf(b)) continue;
      const c = pair(a, op, b);
      if (!c) continue;
      show(c, c.cost + 1.6);
      if (op === '+') show(c.then(['calc', '-', c.ast, 1], c.cost, (x) => x - 1), c.cost + 2); // last of a run
      if (op === '-') show(c.then(['calc', '+', c.ast, 1], c.cost, (x) => x + 1), c.cost + 2);
      if (op === '*') for (const k of [100, 1000, 1e6, 60]) {
        const part = c.then(['calc', '/', c.ast, k], c.cost, (x) => calc('/', x, k));
        show(part, c.cost + 2.2);
        if (k === 100) for (const [base, sign] of [[a, '-'], [b, '-'], [a, '+'], [b, '+']]) show(pair(base, sign, part), c.cost + 2.2); // discount or tax
      }
    }
  }
  for (const c of rowCand ? [...whole, rowCand] : whole) {
    if (!c.ex.some((s) => (s.match(RE.number) || []).length > 1)) continue;
    for (const how of ['sum', 'avg', 'max', 'min', 'count']) {
      const v = c.then(['agg', how, c.ast], c.cost, (s) => agg(how, s));
      if (v) show(v, c.cost + (how === 'sum' ? 2.2 : 2.4));
    }
  }
}

/** Dates as day numbers and times as minutes, so they can be added and subtracted. */
function timeNumbers(cols) {
  const found = [];
  for (const c of cols) for (const style in DATES) for (const k of [0, 1]) {
    const t = c.then(['when', style, k, c.ast], c.cost + 0.4 + 0.2 * k, (s) => when(style, k, s));
    if (t) found.push(Object.assign(t, { kind: style === 'time' ? 'time' : 'day', cost: t.cost + Math.min(1, doubt(t, 1)) }));
  }
  return found;
}

/** A date or time moved by a fixed amount, or by a number found in the row. */
function shiftParts(times, texts, outs, out) {
  const steps = texts.filter((c) => c.cost < 1.6).map((c) => c.then(['num', c.ast], c.cost, num)).filter(Boolean).slice(0, 12);
  for (const t of times) for (const style in DATES) {
    if ((style === 'time') !== (t.kind === 'time')) continue;
    const goal = outs.map((o) => when(style, 0, o));
    if (goal.some((g) => g === null)) continue;
    const by = goal.map((g, i) => g - t.ex[i]);
    if (by.every((b) => b === 0)) continue;
    const moves = [];
    const add = (op, n, price, f) => moves.push(t.then(['calc', op, t.ast, n], t.cost + price, f));
    const dayLong = (a, b) => (t.kind === 'time' ? ((a - b) % 1440 + 1440) % 1440 === 0 : a === b);
    if (by.every((b) => dayLong(b, by[0])) && Math.abs(by[0]) < 4000) {
      const n = t.kind === 'time' ? ((by[0] % 1440) + 1440) % 1440 : by[0];
      add(n < 0 ? '-' : '+', Math.abs(n), 0.8, (x) => x + n);
    }
    for (const s of steps) if (s.ex.every((x, i) => dayLong(by[i], x))) {
      const m = new Cand(['calc', '+', t.ast, s.ast], t.cost + s.cost + 0.3, t.ex.map((x, i) => x + s.ex[i]));
      Object.defineProperty(m, 'sm', { get: () => t.sm.map((x, i) => calc('+', x, s.sm[i])) });
      moves.push(m);
    }
    for (const m of moves) {
      if (!m) continue;
      if (t.kind === 'time') { for (const style of ['HH:MM', 'HH', 'MM']) { const v = m.then(['clock', style, m.ast], m.cost + 1, (x) => clock(style, x)); if (v) out.push(v); } } else for (const part of DATE_PARTS) {
        const v = m.then(['day', part, m.ast], m.cost + 0.9, (x) => day(part, x));
        if (v) out.push(v);
      }
    }
  }
}

function gather(exs, sample, opts) {
  const outs = exs.map((e) => e.out), low = outs.map((o) => o.toLowerCase());
  const shows = (c) => c.ex.every((v, i) => low[i].includes(v.toLowerCase()));
  const width = Math.max(...exs.map((e) => e.row.length));
  const cols = [];
  for (let i = 0; i < width; i++) {
    const ex = exs.map((e) => e.row[i] ?? '');
    if (ex.some((s) => s === '')) continue;
    const c = new Cand(['col', i], i === opts.indexCol ? 1.8 : 0, ex);
    Object.defineProperty(c, 'sm', { value: sample.map((r) => r[i] || null) });
    cols.push(c);
  }
  const text = cols.filter((c) => c.ast[1] !== opts.indexCol);
  const one = [], two = [], parts = [];
  for (const c of text) {
    takeApart(c, separators(c, c.sm), 0, one);
    const digits = c.then(['each', 'digits', 0, '', '', '', c.ast], 1.35, (s) => each('digits', 0, '', '', '', s));
    if (digits) one.push(digits);
  }
  for (const c of text) for (const mark of ["'", '\u2019']) one.push(...[c.then(['swap', mark, '', c.ast], 0.4, (s) => swap(mark, '', s))].filter((x) => x && x.ex.some((v, i) => v !== c.ex[i])));
  const first = distinct(one, 900);
  for (const c of first.filter((c) => c.ex.some((s) => s.length > 1)).slice(0, MAX_BASES)) {
    const inner = [];
    takeApart(c, separators(c, []), 0.3, inner);
    for (const x of inner) if (shows(x) || x.ex.every((v, i) => low[i].includes(v[0].toLowerCase()))) two.push(x);
  }
  const second = distinct(two.sort((a, b) => a.cost - b.cost).slice(0, 2500), 900);
  const bases = [...cols, ...first, ...second].sort((a, b) => a.cost - b.cost);
  const push = (x) => x && parts.push(x);
  for (const c of bases) push(c);

  // First or last few characters, and fixed positions inside short values.
  for (const c of bases) {
    const lens = c.ex.map((s) => Array.from(s).length), n = Math.min(...lens);
    for (let k = 1; k <= Math.min(n, 8); k++) {
      if (lens.every((l) => l === k)) break;
      const p = c.then(['chars', 0, k, c.ast], c.cost + 1 + 0.08 * k, (s) => chars(0, k, s));
      if (p && shows(p)) push(p);
      const q = c.then(['chars', -k, null, c.ast], c.cost + 1.3 + 0.08 * k, (s) => chars(-k, null, s));
      if (q && k < 3) q.cost += 0.6; // the last letter or two of a word is rarely what is meant
      if (q && shows(q)) push(q);
    }
    if (c.cost < 1.6 && n > 2 && n <= 40) {
      for (let i = 0; i < n; i++) for (let j = i + 1; j <= n; j++) {
        if (i === 0 && j <= 8) continue;
        const p = c.then(['chars', i, j, c.ast], c.cost + 2 + 0.05 * i, (s) => chars(i, j, s));
        if (!p || !shows(p)) break;
        push(p);
      }
      for (let i = 1; i < Math.min(n, 12); i++) {
        for (const [a, b] of [[i, null], [0, -i], ...lens.every((l) => l === n) ? [] : [1, 2, 3, 4].map((w) => [-i - w, -i])]) {
          if (b !== null && a < -n) continue;
          const p = c.then(['chars', a, b, c.ast], c.cost + 1.4 + 0.08 * i, (s) => chars(a, b, s));
          if (p && shows(p)) push(p);
        }
      }
    }
  }
  // Text cut off after a number of characters.
  for (const c of text) {
    const s = c.ex[0], from = outs[0].indexOf(s.slice(0, 9));
    if (from < 0 || s.length < 10) continue;
    let k = 9;
    while (k < s.length && s[k] === outs[0][from + k]) k++;
    k = Array.from(s.slice(0, k)).length;
    const p = c.then(['chars', 0, k, c.ast], c.cost + 1.6, (x) => chars(0, k, x));
    if (p && k < s.length && shows(p)) push(p);
  }
  // Changes that apply to every item, such as initials or snake_case. The joining text is read off the output.
  for (const c of [...text, ...first.slice(0, 80)]) {
    for (const kind of ['word', 'part', 'letters', 'digits', 'dotted', 'chunk', 'capital', 'caps', 'number', 'email', 'url', 'code', 'ip']) {
      const lists = c.ex.map((s) => s.match(RE[kind]) ?? []);
      const most = lists.reduce((a, b, i) => (b.length > lists[a].length ? i : a), 0);
      if (lists.some((l) => !l.length) || lists[most].length < 2) continue;
      for (const take of [0, 1, 3]) for (const mode of ['', 'lower', 'upper', 'sentence']) for (const order of ['', 'camel', 'reversed', 'sorted', 'unique']) {
        if (order === 'camel' && mode !== 'lower') continue;
        const mark = '\u0001', probe = each(kind, take, mode, order, mark, c.ex[most]).split(mark);
        if (probe.length < 2 || !probe.every((w) => outs[most].includes(w))) continue;
        const m = new RegExp(escape(probe[0]) + '([^]{0,6}?)' + probe.slice(1, 50).map(escape).join('\\1')).exec(outs[most]);
        if (!m || /^[\p{L}0-9]|[\p{L}0-9]$/u.test(m[1])) continue;
        const glue = m[1], price = c.cost + 1.3 + KINDS[kind][3] + (take ? 0.5 : 0) + (mode ? 0.2 : 0) + ({ '': 0, camel: 0.3, reversed: 0.9 }[order] ?? 0.4) + (/^(|[ ._+/|;,:-]|, | - | \| |; | \/ )$/.test(glue) ? 0 : 1.2) + (/[\p{L}0-9]/u.test(glue) ? textCost(glue, opts.inputs) : 0);
        push(c.then(['each', kind, take, mode, order, glue, c.ast], price, (s) => each(kind, take, mode, order, glue, s)));
      }
    }
    for (const [sep] of separators(c, [])) {
      if (sep.length > 3) continue;
      for (const to of new Set(['', ...outs[0].match(/[^\p{L}\p{M}0-9]+/gu) ?? []])) {
        if (to !== sep && to.length < 4) push(c.then(['swap', sep, to, c.ast], c.cost + 1.5 + (to ? 0 : 0.1), (s) => swap(sep, to, s)));
      }
    }
  }
  // One word replaced or removed, found by lining up the text on either side of it.
  for (const c of [...text, ...first.filter((c) => c.cost < 1.4)]) {
    const s = c.ex[0];
    if (s.length < 2000) for (const m of s.matchAll(RE.word)) {
      const before = s.slice(0, m.index), after = s.slice(m.index + m[0].length), p = outs[0].indexOf(before);
      const q = p < 0 ? -1 : after ? outs[0].indexOf(after, p + before.length) : outs[0].length;
      if (q < 0 || before.length + after.length < 3) continue;
      const to = outs[0].slice(p + before.length, q);
      if (to === m[0] || to.length > 30) continue;
      const rare = c.sm.length ? c.sm.filter((t) => !t?.includes(m[0])).length / c.sm.length : 0; // a word few rows have is a poor rule
      push(c.then(['reword', m[0], to, c.ast], c.cost + 1.2 + 3 * rare + (to ? textCost(to, opts.inputs) / 2 : 0.3), (s) => reword(m[0], to, s)));
    }
  }
  for (const c of [...text, ...first.slice(0, 40)]) for (const kind of ['tag', 'aside', 'mark', 'digits', 'url']) {
    if (c.ex.some((s) => RE[kind].test(s) || (RE[kind].lastIndex = 0))) push(c.then(['strip', kind, c.ast], c.cost + 1.4, (s) => strip(kind, s)));
    RE[kind].lastIndex = 0;
  }
  // Letter case. Runs after the steps above so it can sit on top of any of them.
  for (const c of [...parts]) {
    if (!shows(c)) continue;
    for (const mode of ['lower', 'upper', 'title', 'sentence', 'first']) {
      const p = c.then(['case', mode, c.ast], c.cost + (mode === 'first' ? 0.45 : 0.3), (s) => recase(mode, s));
      if (p && p.ex.some((v, i) => v !== c.ex[i])) { p.ast = ['recase', mode, c.ast]; push(p); }
    }
  }
  // Leading zeros.
  const widths = new Set(outs[0].match(/[0-9]+/g)?.map((d) => d.length));
  for (const c of bases) {
    if (!c.ex.every((s) => /^[0-9]+$/.test(s))) continue;
    for (const w of new Set([1, ...widths])) {
      if (w > 1 && !outs.some((o) => /(?<![0-9])0[0-9]/.test(o))) continue;
      push(c.then(['pad', w, c.ast], c.cost + 0.5, (s) => pad(w, s)));
    }
  }
  numberParts(bases.filter((c) => c.ast[1] !== opts.indexCol && c.ex.every((s) => /[0-9]/.test(s) && s.length < 30)), text,
    text.length > 1 && text.length < 30 ? rowCandidate(exs, sample) : null, outs, parts);
  // Dates and times.
  for (const c of text) for (const style in DATES) for (const k of [0, 1]) {
    if (!c.ex.every((s) => at(s.match(DATE_RE[style]) ?? [], k))) continue;
    for (const part of [...(style === 'time' ? [] : DATE_PARTS), ...(style === 'time' || style === 'unix' ? TIME_PARTS : [])]) {
      const price = c.cost + 1.2 + k * 0.4 + ({ Q: 0.8, yy: 0.3, EEEE: 0.2, EEE: 0.3, do: 0.3 }[part] ?? 0) + (style === 'dMy' || style === 'Mdy' ? 0 : 0.1);
      const p = c.then(['date', style, k, part, c.ast], price, (s) => date(style, k, part, s));
      push(p);
      if (p && /M|E/.test(part)) for (const mode of ['upper', 'lower']) push(p.then(['recase', mode, p.ast], price + 0.3, (s) => recase(mode, s)));
    }
  }
  return parts.filter((c) => c.ex.every((v, i) => outs[i].includes(v)));
}

function rowCandidate(exs, sample) {
  const c = new Cand(['row'], 0.3, exs.map((e) => numbers(...e.row.slice(0, -1)) ?? ''));
  Object.defineProperty(c, 'sm', { value: sample.map((r) => numbers(...r.slice(0, -1))) });
  return c;
}

/** Penalty for a part that fails, or looks different, on rows without examples. */
function doubt(c, weight) {
  if (!c.sm.length) return 0;
  const shapes = new Set(c.ex.map(shapeOf));
  let missing = 0, odd = 0;
  for (const v of c.sm) if (v === null || v === '') missing++; else if (!shapes.has(shapeOf(v))) odd++;
  // Whole cells are allowed to look different from one another; picked-out parts usually look alike.
  const whole = c.ast[0] === 'col' || c.base?.ast[0] === 'col' && c.ast[0] === 'recase';
  return weight * (2.5 * missing + (whole ? 0.3 : 1.1) * odd) / c.sm.length;
}

function textCost(s, inputs, computed) {
  const names = s.match(/[\p{L}\p{M}0-9]+/gu) ?? [];
  let cost = 0.5 + 0.06 * s.length;
  for (const w of names) {
    cost += 0.9 + Math.min(w.length, 8) * 0.7 + (/[0-9]/.test(w) && inputs.every((t) => t.digits) ? 0.8 : 0);
    // Text that is in the input, or that a part can compute, was probably not typed.
    const l = w.toLowerCase(), copied = inputs.every((t) => (w.length > 1 || /[0-9]/.test(w) ? t.text.includes(l) : t.initials.has(l)));
    if (copied || computed?.has(w)) cost += 2.2;
  }
  return cost;
}

/**
 * exs: [{ row: string[], out: string }], sample: rows without examples.
 * Returns [{ ast, cost }], cheapest first; empty when no single program fits.
 */
export function synth(exs, sample, opts = {}) {
  const outs = exs.map((e) => e.out), weight = opts.weight ?? 1, inputs = exs.map((e) => {
    const text = e.row.join('\t').toLowerCase();
    return { text, digits: /[0-9]/.test(text), initials: new Set((text.match(/[\p{L}\p{M}0-9]+/gu) ?? []).map((w) => w[0])) };
  });
  if (outs.every((o) => o === outs[0]) && outs[0] === '') return [{ ast: ['const', ''], cost: 1 }];
  if (outs.some((o) => o === '')) return [];
  const byText = new Map(), huge = outs[0].length > 400, keep = huge ? 4 : KEEP;
  for (const c of gather(exs, sample, { ...opts, inputs })) {
    c.total = c.cost + doubt(c, weight);
    const key = c.ex.join('\u0001');
    if (!byText.has(key)) byText.set(key, []);
    byText.get(key).push(c);
  }
  // Index parts by where they could start in the first output.
  const starts = Array.from({ length: outs[0].length }, () => []);
  for (const list of byText.values()) {
    const ranked = [];
    const seen = new Set();
    for (const c of list.sort((a, b) => a.total - b.total)) {
      const key = c.sm.join('\u0001') + (c.ast[0] === 'date' ? c.ast[1] : '');
      if (!seen.has(key)) { seen.add(key); ranked.push(c); }
      if (ranked.length === 6) break;
    }
    const v = list[0].ex[0];
    if (huge && v.length < 3) continue; // single letters match everywhere in a long text and mean nothing
    for (let p = outs[0].indexOf(v); p >= 0; p = outs[0].indexOf(v, p + 1)) starts[p].push(ranked);
  }
  const n = exs.length;
  const priceOf = new Map(), computed = new Set([...byText.values()].filter((l) => l[0].cost < 2.2 && l[0].ex.every((v) => v === l[0].ex[0])).map((l) => l[0].ex[0]));
  const fixed = (s) => { if (!priceOf.has(s)) priceOf.set(s, textCost(s, inputs, computed)); return priceOf.get(s); };
  const seam = (pos) => (pos.some((p, i) => p > 0 && p < outs[i].length && splitsRun(outs[i][p - 1], outs[i][p])) ? 0.9 : 0);

  // A state is a position in every output, plus whether fixed text was just laid down. Parts are never empty, so
  // walking the first output left to right finds every reachable state, and walking back finds the cheapest ways on.
  const states = new Map(), byStart = Array.from({ length: outs[0].length + 1 }, () => []);
  const reach = (pos, afterText) => {
    const key = pos.join() + afterText;
    let state = states.get(key);
    if (!state) { states.set(key, state = { pos, afterText, moves: [], best: [] }); byStart[pos[0]].push(state); }
    return state;
  };
  const origin = reach(outs.map(() => 0), false);
  for (const here of byStart) for (const { pos, afterText, moves } of here) {
    const left = pos.map((p, i) => outs[i].length - p);
    if (left.some((l) => l === 0)) continue;
    for (const ranked of starts[pos[0]]) {
      const ex = ranked[0].ex;
      let ok = true;
      for (let i = 1; i < n && ok; i++) ok = outs[i].startsWith(ex[i], pos[i]);
      if (ok) moves.push([reach(pos.map((p, i) => p + ex[i].length), false), ranked]);
    }
    if (afterText) continue;
    for (let l = 1; l <= Math.min(...left); l++) {
      if (!outs.every((o, i) => o[pos[i] + l - 1] === outs[0][pos[0] + l - 1])) break;
      // Fixed text can only be followed by a part, so it ends where a part could begin or where the output does.
      if (pos[0] + l < outs[0].length && (l > 200 || !starts[pos[0] + l].length)) continue;
      moves.push([reach(pos.map((p) => p + l), true), outs[0].slice(pos[0], pos[0] + l)]);
    }
  }
  for (const here of byStart.reverse()) for (const state of here) {
    const { pos, moves } = state, found = [], join = seam(pos) + (pos[0] ? 0.4 : 0);
    if (pos.every((p, i) => p === outs[i].length)) { state.best = [{ cost: 0, part: null, rest: null }]; continue; }
    for (const [next, what] of moves) for (const rest of next.best) {
      if (typeof what === 'string') found.push({ cost: join + fixed(what) + rest.cost, part: what, rest });
      else for (const c of what) found.push({ cost: join + c.total + rest.cost, part: c, rest });
    }
    state.best = found.sort((a, b) => a.cost - b.cost).slice(0, keep);
    state.moves = null;
  }
  return origin.best.map(({ cost, part, rest }) => {
    const parts = [];
    for (let p = part, r = rest; p !== null; { part: p, rest: r } = r) parts.push(typeof p === 'string' ? ['const', p] : p.ast);
    const ast = parts.length === 1 ? parts[0] : ['join', ...parts], text = JSON.stringify(ast);
    return { ast, cost: cost + (text.includes('"dmy"') && text.includes('"mdy"') ? 2 : 0) };
  }).sort((a, b) => a.cost - b.cost);
}
