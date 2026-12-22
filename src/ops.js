// The operations a learned program is made of. Exported JavaScript copies these functions verbatim,
// and py.js holds the Python twin of each, so keep every function self-contained.

const WS = ' \\t\\r\\n\\f\\v\\u0085\\u00a0\\u1680\\u2000-\\u200b\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff';
// Everything that is not a letter or digit. Spelled out because Python's re has no \p{L}.
const SEP = WS + '!-/:-@\\[-`{-~\\u00a1-\\u00a9\\u00ab-\\u00b1\\u00b4\\u00b6-\\u00b8\\u00bb\\u00bf\\u00d7\\u00f7' +
  '\\u2010-\\u2027\\u2030-\\u205e\\u2060-\\u2bff\\u3001-\\u303f\\ufe30-\\ufe4f\\uff01-\\uff0f\\u{1f000}-\\u{1faff}';
// shortcut: upper/lower ranges cover English, Western European, Greek and Cyrillic; add Latin Extended-A if Polish or Czech camelCase matters.
const UP = 'A-Z\\u00c0-\\u00d6\\u00d8-\\u00de\\u0391-\\u03a9\\u0400-\\u042f';
const LO = 'a-z\\u00df-\\u00f6\\u00f8-\\u00ff\\u03ac-\\u03ce\\u0430-\\u045f';

// Kinds of thing that can be picked out of text: [pattern, singular, plural, search cost].
// Repeats that could start anywhere have an upper limit, so a very long line cannot make matching crawl.
export const KINDS = {
  word: [`[^${SEP}]+`, 'word', 'words', 0],
  digits: ['[0-9]+', 'run of digits', 'runs of digits', 0.1],
  letters: [`[^${SEP}0-9]+`, 'run of letters', 'runs of letters', 0.2],
  chunk: [`[^${WS}]+`, 'chunk between spaces', 'chunks between spaces', 0.25],
  dotted: [`[^${SEP}]+(?:[-'._\\u2019][^${SEP}]+)*`, 'word (keeping inner - . _ \')', 'words (keeping inner - . _ \')', 0.25],
  number: ["(?:(?<![0-9A-Za-z)])-)?[0-9]+(?:,[0-9]{3})*(?:\\.[0-9]+)?", 'number', 'numbers', 0.3],
  capital: [`[${UP}][${LO}]+`, 'capitalised word', 'capitalised words', 0.6],
  caps: [`[${UP}]+(?![${LO}])`, 'run of capitals', 'runs of capitals', 0.6],
  part: [`[${UP}]+(?![${LO}])|[${UP}]?[${LO}]+|[0-9]+|[^${SEP}0-9${UP}${LO}]+`, 'inner word', 'inner words', 0.5],
  code: ['[A-Z]{1,20}[-_]?[0-9]+', 'code like AB-123', 'codes like AB-123', 0.3],
  money: [`[$\\u20ac\\u00a3\\u20b9\\u00a5] ?[0-9]+(?:,[0-9]{2,3})*(?:\\.[0-9]+)?`, 'amount of money', 'amounts of money', 0],
  email: [`[^${WS}<>(),;:"'@]{1,64}@[^${WS}<>(),;:"'@]{1,250}[^${SEP}]`, 'email address', 'email addresses', -0.3],
  url: [`https?://[^${WS}"<>)]+`, 'web address', 'web addresses', -0.3],
  ip: ['[0-9]{1,3}(?:\\.[0-9]{1,3}){3}', 'IP address', 'IP addresses', -0.2],
  mixed: [`(?<![^${SEP}])(?=[^${SEP}]*[0-9])(?=[^${SEP}]*[A-Za-z])[^${SEP}]{2,}`, 'word mixing letters and digits', 'words mixing letters and digits', 0.3],
  sentence: [`[^${WS}][^\\n]{0,500}?(?<![.!?])[.!?]+(?=[${WS}]|$)`, 'sentence', 'sentences', 0.2],
  inside: ['(?<=\\()[^()]*(?=\\))', 'text inside brackets', 'texts inside brackets', 0],
  boxed: ['(?<=\\[)[^\\[\\]]*(?=\\])', 'text inside square brackets', 'texts inside square brackets', 0],
  untagged: ['(?<=>)[^<>]+(?=<)', 'text between tags', 'texts between tags', 0.1],
  // The last three are only ever removed, never picked out, so they have no search cost.
  tag: ['<[^<>]*>', 'tag', 'tags'],
  aside: ['\\([^()]*\\)', 'part in brackets', 'parts in brackets'],
  mark: [`(?![${WS}])[${SEP}]`, 'punctuation mark', 'punctuation marks'],
  day: ['[0-9]{4}-[0-9]{2}-[0-9]{2}', 'date like 2024-01-31', 'dates like 2024-01-31', -0.1],
  time: ['[0-9]{1,2}:[0-9]{2}(?::[0-9]{2})?', 'time', 'times', 0],
};
export const RE = Object.fromEntries(Object.entries(KINDS).map(([k, v]) => [k, new RegExp(v[0], 'gu')]));

const MON = '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?';
const NTH = '(?:st|nd|rd|th)?';
// How a date is written: [pattern, which group is year, month, day, description].
export const DATES = {
  ymd: ['(?<![0-9])([0-9]{4})[-/.]([0-9]{1,2})[-/.]([0-9]{1,2})(?![0-9])', 1, 2, 3, 'year-month-day'],
  mdy: ['(?<![0-9])([0-9]{1,2})[-/.]([0-9]{1,2})[-/.]([0-9]{4}|[0-9]{2})(?![0-9])', 3, 1, 2, 'month/day/year'],
  dmy: ['(?<![0-9])([0-9]{1,2})[-/.]([0-9]{1,2})[-/.]([0-9]{4}|[0-9]{2})(?![0-9])', 3, 2, 1, 'day/month/year'],
  ym: ['(?<![-/0-9])([0-9]{4})[-/]([0-9]{2})(?![-/0-9])', 1, 2, 0, 'year-month'],
  compact: ['(?<![0-9])([0-9]{4})([0-9]{2})([0-9]{2})(?![0-9])', 1, 2, 3, 'yyyymmdd'],
  dMy: [`(?<![0-9])([0-9]{1,2})${NTH}[-/ ,.]*${MON}[-/ ,.]*([0-9]{4}|[0-9]{2})(?![0-9])`, 3, 2, 1, 'day month-name year'],
  Mdy: [`(?<![a-z])${MON}[-/ ,.]*([0-9]{1,2})${NTH}[-/ ,.]+([0-9]{4})(?![0-9])`, 3, 1, 2, 'month-name day year'],
  unix: ['(?<![0-9])([0-9]{10}|[0-9]{13})(?![0-9])', 0, 0, 0, 'Unix time, in UTC'],
  time: ['(?<![0-9:])([0-9]{1,2}):([0-9]{2})(?::([0-9]{2}))?(?![0-9:])(?:[.][0-9]+)? ?([ap]\\.?m\\b)?', 0, 0, 0, 'time of day'],
};
export const DATE_RE = Object.fromEntries(Object.entries(DATES).map(([k, v]) => [k, new RegExp(v[0], 'gi')]));
export const MONTHS = 'January February March April May June July August September October November December'.split(' ');
export const DAYS = 'Sunday Monday Tuesday Wednesday Thursday Friday Saturday'.split(' ');

/** Item k of a list; negative k counts from the end. */
export function at(list, k) {
  return list[k < 0 ? list.length + k : k] ?? null;
}
export function trim(s) {
  return s.replace(/^[\s\u0085\u200b]+|(?<![\s\u0085\u200b])[\s\u0085\u200b]+$/g, '');
}
/** The k-th thing of a kind. */
export function nth(kind, k, s) {
  if (s === null) return null;
  return at(s.match(RE[kind]) || [], k);
}
/** Pieces i to j after splitting on a separator, or null if the separator is missing. */
export function pieces(sep, i, j, s) {
  if (s === null) return null;
  const p = s.split(sep), n = p.length;
  if (i < 0) i += n;
  if (j < 0) j += n;
  if (n < 2 || i < 0 || j >= n || i > j) return null;
  return trim(p.slice(i, j + 1).join(sep)) || null;
}
/** Characters i up to j; null j means to the end. */
export function chars(i, j, s) {
  if (s === null) return null;
  return Array.from(s).slice(i, j ?? undefined).join('') || null;
}
export function recase(mode, s) {
  if (s === null) return null;
  const cap = (w) => { const [a = '', ...b] = w; return a.toUpperCase() + b.join(''); };
  if (mode === 'lower') return s.toLowerCase();
  if (mode === 'upper') return s.toUpperCase();
  if (mode === 'first') return cap(s);
  if (mode === 'sentence') return cap(s.toLowerCase());
  // Three letters after an apostrophe tells O'Brien from don't and we're.
  return s.toLowerCase().replace(RE.letters, (w, at, all) =>
    /['\u2019]$/.test(all.slice(0, at)) && at > 1 && Array.from(w).length < 3 ? w : cap(w));
}
/** Take every thing of a kind, change each one, and join them. */
export function each(kind, take, mode, order, glue, s) {
  if (s === null) return null;
  let list = s.match(RE[kind]);
  if (!list) return null;
  if (take) list = list.map((w) => chars(0, take, w));
  if (mode) list = list.map((w) => recase(mode, w));
  if (mode === 'lower' && order === 'camel') list = list.map((w, i) => (i ? recase('sentence', w) : w));
  if (order === 'reversed') list.reverse();
  if (order === 'sorted') list.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  if (order === 'unique') list = [...new Set(list)];
  return list.join(glue);
}
export function swap(from, to, s) {
  if (s === null) return null;
  return s.split(from).join(to) || null;
}
/** Change one whole word wherever it appears. */
export function reword(from, to, s) {
  if (s === null) return null;
  return trim(s.replace(RE.word, (w) => (w === from ? to : w))) || null;
}
/** Remove every thing of a kind and close the gaps. */
export function strip(kind, s) {
  if (s === null) return null;
  return trim(s.replace(RE[kind], '').replace(/ {2,}/g, ' ')) || null;
}
/** Whole number with leading zeros removed, then added back up to a width. */
export function pad(width, s) {
  if (s === null) return null;
  return /^[0-9]+$/.test(s) ? s.replace(/^0+(?=[0-9])/, '').padStart(width, '0') : null;
}
/** Read text as a number: handles 1,234.50, $12, 45% and (12) for negatives. */
export function num(s) {
  if (s === null) return null;
  const m = /^(\()?([-+])?[$\u20ac\u00a3\u20b9\u00a5]? ?([-+])?([0-9]+(?:,[0-9]{2,3})*(?:\.[0-9]+)?|\.[0-9]+)%?(\))?$/.exec(trim(s));
  if (!m || !m[1] !== !m[5]) return null;
  const x = Number(m[4].replace(/,/g, ''));
  if (x >= 1e15) return null; // too long to hold exactly: a card number or an ID, not a quantity
  return m[1] || m[2] === '-' || m[3] === '-' ? -x : x;
}
export function calc(op, a, b) {
  if (a === null || b === null) return null;
  const x = op === '+' ? a + b : op === '-' ? a - b : op === '*' ? a * b : b === 0 ? null : a / b;
  return x === null || !Number.isFinite(x) ? null : x;
}
/** Total, average and so on over every number in the text. */
export function agg(how, s) {
  if (s === null) return null;
  const list = (s.match(RE.number) || []).map((w) => Number(w.replace(/,/g, '')));
  if (!list.length || !list.every(Number.isFinite)) return null;
  if (how === 'count') return list.length;
  if (how === 'min') return list.reduce((a, b) => (b < a ? b : a));
  if (how === 'max') return list.reduce((a, b) => (b > a ? b : a));
  const sum = list.reduce((a, b) => a + b, 0);
  if (!Number.isFinite(sum)) return null;
  return how === 'sum' ? sum : sum / list.length;
}
/** Write a number with fixed decimals, rounding half away from zero. Decimals -1 writes only what is needed; commas '+' always shows the sign. */
export function fmt(decimals, commas, x) {
  if (x === null) return null;
  // 15 significant digits drops floating-point noise such as 0.30000000000000004.
  const [m, e] = Math.abs(x).toExponential(14).split('e');
  if (Number(e) + Math.max(decimals, 0) > 14) return null; // more digits than a number can hold exactly
  const d = decimals < 0 ? 10 : decimals, shift = 14 - Number(e) - d;
  let n = BigInt(m.replace('.', ''));
  if (shift > 0) { const p = 10n ** BigInt(shift); n = (n * 2n + p) / (2n * p); } else n *= 10n ** BigInt(-shift);
  const s = n.toString().padStart(d + 1, '0');
  let int = s.slice(0, s.length - d), frac = s.slice(s.length - d);
  if (decimals < 0) frac = frac.replace(/0+$/, '');
  if (commas === true) int = int.replace(/\B(?=([0-9]{3})+$)/g, ',');
  return (x < 0 && n > 0n ? '-' : commas === '+' ? '+' : '') + int + (frac && '.' + frac);
}
/** Read the k-th date written a given way. */
export function readDate(style, k, s) {
  const m = s === null ? null : at([...s.matchAll(DATE_RE[style])], k);
  if (!m) return null;
  if (style === 'time') {
    let h = Number(m[1]);
    const min = Number(m[2]), sec = Number(m[3] || 0);
    if (m[4]) { if (h < 1 || h > 12) return null; h = (h % 12) + (/^p/i.test(m[4]) ? 12 : 0); }
    return h > 23 || min > 59 || sec > 59 ? null : { h, min, sec };
  }
  if (style === 'unix') {
    const t = new Date(Number(m[1]) * (m[1].length === 10 ? 1000 : 1));
    return { Y: t.getUTCFullYear(), M: t.getUTCMonth() + 1, D: t.getUTCDate(), h: t.getUTCHours(), min: t.getUTCMinutes(), sec: t.getUTCSeconds() };
  }
  const [, y, mo, d] = DATES[style], D = d ? Number(m[d]) : 1;
  let Y = Number(m[y]);
  if (m[y].length === 2) Y += Y < 69 ? 2000 : 1900;
  const M = Number(m[mo]) || MONTHS.findIndex((n) => n.slice(0, 3).toLowerCase() === m[mo].toLowerCase()) + 1;
  if (Y < 1 || M < 1 || M > 12 || D < 1 || D > [31, Y % 4 || (Y % 100 === 0 && Y % 400) ? 28 : 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][M - 1]) return null;
  return { Y, M, D };
}
/** Write one part of a date or time. */
export function datePart(part, t) {
  if (t === null) return null;
  const { Y, M, D, h, min, sec } = t, two = (n) => String(n).padStart(2, '0');
  if (Y !== undefined) {
    if (part === 'yyyy') return String(Y).padStart(4, '0');
    if (part === 'yy') return two(Y % 100);
    if (part === 'MMMM') return MONTHS[M - 1];
    if (part === 'MMM') return MONTHS[M - 1].slice(0, 3);
    if (part === 'MM') return two(M);
    if (part === 'M') return String(M);
    if (part === 'dd') return two(D);
    if (part === 'd') return String(D);
    if (part === 'do') return D + (D > 10 && D < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][D % 10] || 'th');
    if (part === 'Q') return String(Math.ceil(M / 3));
    if (part === 'EEEE' || part === 'EEE') {
      const name = DAYS[new Date(new Date(0).setUTCFullYear(Y, M - 1, D)).getUTCDay()];
      return part === 'EEEE' ? name : name.slice(0, 3);
    }
  }
  if (h !== undefined) {
    if (part === 'HH') return two(h);
    if (part === 'H') return String(h);
    if (part === 'hh') return two(h % 12 || 12);
    if (part === 'h') return String(h % 12 || 12);
    if (part === 'mm') return two(min);
    if (part === 'ss') return two(sec);
    if (part === 'AM') return h < 12 ? 'AM' : 'PM';
  }
  return null;
}
export function date(style, k, part, s) {
  return datePart(part, readDate(style, k, s));
}
/** A date as a day number, or a time as minutes since midnight, for arithmetic. */
export function when(style, k, s) {
  const t = readDate(style, k, s);
  if (t === null) return null;
  return style === 'time' ? t.h * 60 + t.min + t.sec / 60 : new Date(0).setUTCFullYear(t.Y, t.M - 1, t.D) / 864e5;
}
/** One part of a day number, the reverse of when(). */
export function day(part, x) {
  if (x === null || !Number.isInteger(x) || x < -719162 || x > 2932896) return null;
  const t = new Date(x * 864e5);
  return datePart(part, { Y: t.getUTCFullYear(), M: t.getUTCMonth() + 1, D: t.getUTCDate() });
}
/** Write a number of minutes (or seconds, for styles with S) as a clock would. */
export function clock(style, x) {
  if (x === null || x < 0 || x > 1e12) return null;
  const n = Math.floor(x + 1e-6), a = Math.floor(n / 60), b = n % 60, two = (v) => String(v).padStart(2, '0');
  if (style === 'HH:MM') return two(a % 24) + ':' + two(b);
  if (style === 'HH') return two(a % 24);
  if (style === 'MM') return two(b);
  if (style === 'H:MM') return a + ':' + two(b);
  if (style === 'H') return String(a);
  if (style === 'M') return String(b);
  if (style === 'M:SS') return a + ':' + two(b);
  if (style === 'MM:SS') return two(a) + ':' + two(b);
  return (style === 'HH:MM:SS' ? two(Math.floor(a / 60)) : Math.floor(a / 60)) + ':' + two(a % 60) + ':' + two(b);
}
export const CLOCKS = ['HH:MM', 'HH', 'MM', 'H:MM', 'H', 'M', 'M:SS', 'MM:SS', 'HH:MM:SS', 'H:MM:SS'];
export const DATE_PARTS = ['yyyy', 'yy', 'MMMM', 'MMM', 'MM', 'M', 'dd', 'd', 'do', 'Q', 'EEEE', 'EEE'];
export const TIME_PARTS = ['HH', 'H', 'hh', 'h', 'mm', 'ss', 'AM'];

/** Yes/no questions about one cell, used to choose between branches. */
export function test(kind, a, b, s) {
  if (kind === 'is') return s === a;
  if (kind === 'has') return s.includes(a);
  if (kind === 'starts') return s.startsWith(a);
  if (kind === 'ends') return s.endsWith(a);
  if (kind === 'count') return (s.match(RE[a]) || []).length === b;
  if (kind === 'split') return s.split(a).length === b;
  if (kind === 'blank') return trim(s) === '';
  const x = num(s) ?? num(nth('number', 0, s));
  if (kind === 'above') { const y = num(a) ?? num(nth('number', 0, a)); return x !== null && y !== null && x > y; }
  return x !== null && (kind === 'under' ? x < a : x >= a);
}

/** Does a condition hold for a row? 'above' compares two columns, so its first setting is a column number. */
export function check([kind, a, b, col], row) {
  return test(kind, kind === 'above' ? row[a] ?? '' : a, b, row[col] ?? '');
}
/** The cells of a row that are numbers. */
export function numbers(...cells) {
  return cells.filter((c) => num(c) !== null).join('\t') || null;
}
export function cell(s) {
  return s || null;
}
/** Glue parts together; null if any part is missing. */
export function join(...parts) {
  return parts.includes(null) ? null : parts.join('');
}

const FN = { nth, pieces, chars, recase, each, swap, reword, strip, pad, num, agg, fmt, date, when, day, clock };

/** Run a program on one row: its cells, then the row number. Returns null when it does not apply. */
export function run(ast, row) {
  const [op, ...a] = ast;
  if (op === 'const') return a[0];
  if (op === 'col') return cell(row[a[0]]);
  if (op === 'row') return numbers(...row.slice(0, -1));
  if (op === 'join') return join(...a.map((p) => run(p, row)));
  if (op === 'if') {
    for (const [[kind, x, y, col], then] of a[0]) if (check([kind, x, y, col], row)) return run(then, row);
    return a[1] ? run(a[1], row) : null;
  }
  if (op === 'calc') return calc(a[0], run(a[1], row), typeof a[2] === 'number' ? a[2] : run(a[2], row));
  return FN[op](...a.slice(0, -1), run(a[a.length - 1], row));
}
