// Turns a learned program into Python, JavaScript or plain English, and checks programs loaded from a file.
import * as ops from './ops.js';
import { KINDS, DATES, DATE_PARTS, TIME_PARTS, CLOCKS } from './ops.js';
import { PY, PY_IMPORTS } from './python.js';

const NEEDS = {
  nth: ['at'], pieces: ['trim'], each: ['recase'], num: ['trim'], reword: ['trim'], strip: ['trim'],
  readDate: ['at'], datePart: [], date: ['datePart', 'readDate'], when: ['readDate'], day: ['datePart'], clock: [], cell: [], numbers: ['num'], test: ['trim', 'num', 'nth'],
  at: [], trim: [], chars: [], recase: [], swap: [], pad: [], calc: [], agg: [], fmt: [], join: [],
};
const isExpr = (x) => Array.isArray(x);

function walk(ast, visit) {
  visit(ast);
  if (ast[0] === 'if') { for (const [cond, then] of ast[1]) { visit(['test', ...cond]); walk(then, visit); } if (ast[2]) walk(ast[2], visit); } else ast.slice(1).filter(isExpr).forEach((x) => walk(x, visit));
}

/** Everything an export needs: helper functions in dependency order, patterns and columns. */
function needs(ast) {
  const helpers = new Set(), kinds = new Set(), styles = new Set(), cols = new Set();
  const add = (name) => { if (!helpers.has(name) && name in NEEDS) { NEEDS[name].forEach(add); helpers.add(name); } };
  walk(ast, (n) => {
    add(n[0]);
    if (n[0] === 'nth' || n[0] === 'each') kinds.add(n[1]);
    if (n[0] === 'each') add('chars');
    if (n[0] === 'recase' || n[0] === 'each') kinds.add('letters');
    if (n[0] === 'row') add('numbers');
    if (n[0] === 'agg') kinds.add('number');
    if (n[0] === 'reword') kinds.add('word');
    if (n[0] === 'strip') kinds.add(n[1]);
    if (n[0] === 'date' || n[0] === 'when') styles.add(n[1]);
    if (n[0] === 'day') styles.add('');
    if (n[0] === 'col') { cols.add(n[1]); add('cell'); }
    if (n[0] === 'test') { if (n[1] === 'count') kinds.add(n[2]); kinds.add('number'); cols.add(n[4]); if (n[1] === 'above') cols.add(n[2]); }
  });
  return { helpers: [...helpers], kinds: [...kinds], styles: [...styles], cols: [...cols] };
}

const RESERVED = new Set(('and as assert async await break case class const continue debugger def default del delete do elif else enum except export extends false False finally for from function global ' +
  'if implements import in instanceof interface is lambda let match new None nonlocal not null or package pass private protected public raise return self static super switch this throw true True try typeof ' +
  'var void while with yield re math args list str int float len transform Decimal datetime RE DATE_RE DATES MONTHS DAYS arguments eval').split(' ').concat(Object.keys(NEEDS)));
/** Function parameter names, taken from column headings where they make valid names. */
function params(opts) {
  const { columns = ['text'] } = opts, used = new Set(['row_number']);
  return columns.map((name, i) => {
    let p = String(name).normalize('NFKD').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').toLowerCase();
    if (!/^[a-z]/.test(p) || RESERVED.has(p)) p = 'col' + (i + 1);
    while (used.has(p)) p += '_';
    used.add(p);
    return p;
  }).concat('row_number');
}

function write(ast, names, lit, row, call = (f) => f) {
  const go = (n) => {
    if (n[0] === 'const') return lit(n[1]);
    if (n[0] === 'col') return `cell(${names[n[1]]})`;
    if (n[0] === 'row') return row;
    return `${call(n[0])}(${n.slice(1).map((x) => (isExpr(x) ? go(x) : lit(x))).join(', ')})`;
  };
  return go(ast);
}

const banner = (n) => `Written by followsuit from ${n === 1 ? '1 example' : `${n ?? 'your'} examples`}.`;

export function toPython(ast, opts = {}) {
  const need = needs(ast), names = params(opts), width = names.length - 1;
  const lit = (x) => (x === null ? 'None' : x === true ? 'True' : x === false ? 'False' : JSON.stringify(x).replace(/\x7f/g, '\\x7f'));
  const pattern = (s) => JSON.stringify(s.replace(/\\u\{([0-9a-f]+)\}/g, (_, h) => '\\U' + h.padStart(8, '0')));
  const imports = ['import re', ...new Set(need.helpers.flatMap((h) => PY_IMPORTS[h] ?? []))];
  imports.sort((a, b) => a.startsWith('from') - b.startsWith('from') || (a < b ? -1 : 1));
  const usesIndex = need.cols.includes(width);
  const args = names.slice(0, usesIndex ? width + 1 : width);
  const go = (n) => write(n, names, lit, `numbers(${names.slice(0, -1).join(', ')})`);
  const body = [];
  if (ast[0] === 'if') {
    for (const [[kind, a, b, col], then] of ast[1]) body.push(`    if test(${lit(kind)}, ${kind === 'above' ? names[a] : lit(a)}, ${lit(b)}, ${names[col]}):`, `        return ${go(then)}`);
    body.push(`    return ${ast[2] ? go(ast[2]) : 'None'}`);
  } else body.push(`    return ${go(ast)}`);
  const out = [`"""${banner(opts.examples)} transform() returns None for text it does not fit."""`, ...(width === 1 ? ['import sys'] : []), ...imports, ''];
  if (need.kinds.length) out.push('RE = {', ...need.kinds.map((k) => `    ${lit(k)}: re.compile(${pattern(KINDS[k][0])}),`), '}');
  if (need.styles.length) {
    out.push('# pattern, then which group holds the year, month and day');
    out.push('DATE_RE = {', ...need.styles.filter(Boolean).map((k) => `    ${lit(k)}: (re.compile(${pattern(DATES[k][0])}, re.I | re.A), ${DATES[k].slice(1, 4).join(', ')}),`), '}');
    out.push(`MONTHS = ${JSON.stringify(ops.MONTHS.join(' '))}.split()`, 'DAYS = "Monday Tuesday Wednesday Thursday Friday Saturday Sunday".split()');
  }
  for (const h of need.helpers) out.push('', '', PY[h]);
  out.push('', '', `def transform(${args.join(', ')}):`, ...body);
  if (width === 1) {
    out.push('', '', 'if __name__ == "__main__":', `    for ${usesIndex ? 'number, line in enumerate(sys.stdin, 1)' : 'line in sys.stdin'}:`,
      `        result = transform(line.rstrip("\\r\\n")${usesIndex ? ', str(number)' : ''})`, '        print("" if result is None else result)');
  }
  return out.join('\n') + '\n';
}

export function toJS(ast, opts = {}) {
  const need = needs(ast), names = params(opts), width = names.length - 1, lit = (x) => JSON.stringify(x);
  const args = names.slice(0, need.cols.includes(width) ? width + 1 : width);
  const go = (n) => write(n, names, lit, `numbers(${names.slice(0, -1).join(', ')})`);
  const out = [`// ${banner(opts.examples)} transform() returns null for text it does not fit.`, ''];
  if (need.kinds.length) out.push('const RE = {', ...need.kinds.map((k) => `  ${k}: new RegExp(${lit(KINDS[k][0])}, 'gu'),`), '};');
  if (need.styles.length) {
    out.push('// pattern, then which group holds the year, month and day');
    out.push('const DATES = {', ...need.styles.filter(Boolean).map((k) => `  ${k}: ${lit(DATES[k].slice(0, 4))},`), '};');
    out.push('const DATE_RE = Object.fromEntries(Object.entries(DATES).map(([k, v]) => [k, new RegExp(v[0], \'gi\')]));');
    out.push(`const MONTHS = ${lit(ops.MONTHS)};`, `const DAYS = ${lit(ops.DAYS)};`);
  }
  for (const h of need.helpers) out.push('', ops[h].toString());
  out.push('', `export function transform(${args.join(', ')}) {`);
  if (ast[0] === 'if') {
    for (const [[kind, a, b, col], then] of ast[1]) out.push(`  if (test(${lit(kind)}, ${kind === 'above' ? names[a] : lit(a)}, ${lit(b)}, ${names[col]})) return ${go(then)};`);
    out.push(`  return ${ast[2] ? go(ast[2]) : 'null'};`);
  } else out.push(`  return ${go(ast)};`);
  return out.concat('}').join('\n') + '\n';
}

// ---- Plain English ----
const NAMED = { ' ': 'space', ',': 'comma', '.': 'dot', '-': 'dash', '_': 'underscore', '/': 'slash', '\\': 'backslash', ':': 'colon', ';': 'semicolon', '\t': 'tab', '"': 'double quote', "'": 'apostrophe', '|': 'bar', '@': '@ sign', '#': '# sign' };
const quote = (s) => `“${s}”`;
const mark = (s) => NAMED[s] ?? quote(s);
const ORD = ['first', 'second', 'third'];
const ordinal = (n) => ORD[n - 1] ?? n + (n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
const place = (k) => (k >= 0 ? ordinal(k + 1) : k === -1 ? 'last' : `${ordinal(-k)}-to-last`);
const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
const amount = (x) => x.toLocaleString('en-US', { maximumFractionDigits: 10 });
const CASES = { lower: 'in lower case', upper: 'in UPPER CASE', title: 'in Title Case', sentence: 'with only the first letter capital', first: 'with its first letter capital' };
const PART = { yyyy: 'year', yy: 'two-digit year', MMMM: 'month name', MMM: 'short month name', MM: 'two-digit month', M: 'month number', dd: 'two-digit day', d: 'day', do: 'day with st/nd/rd/th', Q: 'quarter', EEEE: 'weekday', EEE: 'short weekday',
  HH: 'two-digit hour (24-hour)', H: 'hour (24-hour)', hh: 'two-digit hour (12-hour)', h: 'hour (12-hour)', mm: 'minutes', ss: 'seconds', AM: 'AM or PM' };

/** Plain-English steps: [{ when: string | null, parts: [string] }]. */
export function explain(ast, opts = {}) {
  const { columns = ['text'] } = opts;
  const colName = (i) => (i >= columns.length ? 'the row number' : columns.length === 1 ? 'the text' : quote(columns[i]));
  const say = (n) => {
    const x = n.at(-1), whole = isExpr(x) && x[0] === 'col', inner = isExpr(x) ? say(x) : '';
    const of = whole && columns.length === 1 ? '' : ` of ${inner}`;
    switch (n[0]) {
      case 'const': return n[1] === '' ? 'nothing' : `the fixed text ${quote(n[1])}`;
      case 'col': return colName(n[1]);
      case 'row': return 'the row';
      case 'nth': return `the ${place(n[2])} ${KINDS[n[1]][1]}${of}`;
      case 'pieces': {
        const [, sep, i, j] = n, m = mark(sep), from = whole && columns.length === 1 ? '' : ` in ${inner}`;
        if (i === 0 && j === 0) return `what comes before the first ${m}${from}`;
        if (i === -1 && j === -1) return `what comes after the last ${m}${from}`;
        if (i > 0 && j === -1) return `everything after the ${ordinal(i)} ${m}${from}`;
        if (i === 0 && j < -1) return `everything before the ${place(j + 1)} ${m}${from}`;
        if (i === j) return `the ${place(i)} piece${of}, split at each ${m}`;
        return i === 0 ? `the first ${j + 1} pieces${of}, split at each ${m}` : `the last ${-i} pieces${of}, split at each ${m}`;
      }
      case 'chars': {
        const [, i, j] = n;
        if (i === 0 && j > 0) return `the first ${j === 1 ? 'character' : plural(j, 'character')} of ${inner}`;
        if (i === 0) return `${inner} without its last ${j === -1 ? 'character' : plural(-j, 'character')}`;
        if (j === null) return i < 0 ? `the last ${i === -1 ? 'character' : plural(-i, 'character')} of ${inner}` : `${inner} without its first ${i === 1 ? 'character' : plural(i, 'character')}`;
        if (i < 0) return j === i + 1 ? `character ${-i} from the end of ${inner}` : `characters ${-i} to ${-j + 1} from the end of ${inner}`;
        return j === i + 1 ? `character ${i + 1} of ${inner}` : `characters ${i + 1} to ${j} of ${inner}`;
      }
      case 'recase': return `${inner}, ${CASES[n[1]]}`;
      case 'each': {
        const [, kind, take, mode, order, glue] = n;
        const bits = [`every ${KINDS[kind][1]}${of}`];
        if (take) bits.push(take === 1 ? 'first letter only' : `first ${take} letters only`);
        if (order === 'camel') bits.push('in camelCase'); else if (mode) bits.push(CASES[mode]);
        if (order === 'reversed') bits.push('in reverse order');
        if (order === 'sorted') bits.push('sorted');
        if (order === 'unique') bits.push('without repeats');
        return `${bits.join(', ')}, ${glue ? `joined by ${mark(glue)}` : 'run together'}`;
      }
      case 'reword': return n[2] ? `${inner} with the word ${quote(n[1])} changed to ${quote(n[2])}` : `${inner} without the word ${quote(n[1])}`;
      case 'strip': return `${inner} with every ${KINDS[n[1]][1]} removed`;
      case 'when': return `the ${n[2] ? `${place(n[2])} ` : ''}${n[1] === 'time' ? 'time' : 'date'} in ${inner}${/^(mdy|dmy)$/.test(n[1]) ? ` (${DATES[n[1]][4]})` : ''}`;
      case 'day': return `the ${PART[n[1]]} of (${inner}${JSON.stringify(x).split('"when"').length === 2 ? ' days' : ''})`;
      case 'clock': return `${inner}, ${{ H: 'as whole hours', M: 'as the minutes left over' }[n[1]] ?? `written as ${n[1].toLowerCase()}`}`;
      case 'swap': return n[2] ? `${inner} with every ${mark(n[1])} changed to ${mark(n[2])}` : `${inner} with every ${mark(n[1])} removed`;
      case 'pad': return n[1] === 1 ? `${inner} without leading zeros` : `${inner}, padded with zeros to ${n[1]} digits`;
      case 'num': return inner;
      case 'fmt': return `${inner}${n[1] < 0 ? '' : n[1] ? `, to ${plural(n[1], 'decimal')}` : ', as a whole number'}${n[2] === '+' ? ', with a plus or minus sign' : n[2] ? ', with thousands commas' : ''}`;
      case 'calc': {
        if (n[2][0] === 'when' && n[2][1] === 'time' && n[3] > 720) return `${say(n[2])} minus ${plural(1440 - n[3], 'minute')}`; // times wrap at midnight
        const side = (y) => (y[0] === 'calc' ? `(${say(y)})` : say(y));
        return `${side(n[2])} ${{ '+': 'plus', '-': 'minus', '*': 'times', '/': 'divided by' }[n[1]]} ${isExpr(n[3]) ? side(n[3]) : amount(n[3])}`;
      }
      case 'agg': return `the ${{ sum: 'total', avg: 'average', min: 'smallest', max: 'largest', count: 'count' }[n[1]]} of the numbers in ${inner}`;
      case 'date': {
        const what = n[1] === 'time' ? 'time' : 'date', from = whole && columns.length === 1 ? '' : ` in ${inner}`;
        return `the ${PART[n[3]]} of the ${n[2] ? 'second ' : ''}${what}${from}${n[1] === 'time' ? '' : ` (${DATES[n[1]][4]})`}`;
      }
    }
    return n[0];
  };
  const parts = (n) => (n[0] === 'join' ? n.slice(1).map(say) : [say(n)]);
  if (ast[0] !== 'if') return [{ when: null, parts: parts(ast) }];
  const cond = ([kind, a, b, c]) => {
    const s = colName(c);
    switch (kind) {
      case 'is': return `${s} is ${quote(a)}`;
      case 'has': return `${s} contains ${quote(a)}`;
      case 'starts': return `${s} starts with ${quote(a)}`;
      case 'ends': return `${s} ends with ${quote(a)}`;
      case 'blank': return `${s} is blank`;
      case 'count': return b ? `${s} has exactly ${b} ${KINDS[a][b === 1 ? 1 : 2]}` : `${s} has no ${KINDS[a][2]}`;
      case 'split': return b === 1 ? `${s} has no ${mark(a)}` : `${s} has exactly ${plural(b - 1, mark(a))}`;
      case 'above': return `the number in ${s} is more than the number in ${colName(a)}`;
      case 'under': return `the number in ${s} is under ${amount(a)}`;
      default: return `the number in ${s} is ${amount(a)} or more`;
    }
  };
  const out = ast[1].map(([c, then]) => ({ when: `When ${cond(c)}`, parts: parts(then) }));
  return ast[2] ? [...out, { when: 'Otherwise', parts: parts(ast[2]) }] : out;
}

// ---- Programs loaded from a file ----
const int = (x) => Number.isInteger(x) && Math.abs(x) < 1e6, str = (x) => typeof x === 'string', oneOf = (...l) => (x) => l.includes(x);
const kind = (x) => Object.hasOwn(KINDS, x), finite = (x) => typeof x === 'number' && Number.isFinite(x);
const modes = ['lower', 'upper', 'title', 'sentence', 'first'];
const text = 'text', number = 'number';
const RULES = {
  const: [text, str], col: [text, (x) => int(x) && x >= 0], row: [text], nth: [text, kind, int, text], pieces: [text, (x) => str(x) && x !== '', int, int, text],
  chars: [text, int, (x) => x === null || int(x), text], recase: [text, oneOf(...modes), text],
  each: [text, kind, (x) => int(x) && x >= 0, oneOf('', ...modes), oneOf('', 'camel', 'reversed', 'sorted', 'unique'), str, text],
  swap: [text, (x) => str(x) && x !== '', str, text], pad: [text, (x) => int(x) && x > 0 && x < 1000, text], num: [number, text],
  calc: [number, oneOf('+', '-', '*', '/'), number, (x) => finite(x) || fits(x, number)], agg: [number, oneOf('sum', 'avg', 'min', 'max', 'count'), text],
  reword: [text, (x) => str(x) && x !== '', str, text], strip: [text, kind, text], when: [number, (x) => Object.hasOwn(DATES, x), int, text],
  day: [text, oneOf(...DATE_PARTS), number], clock: [text, oneOf(...CLOCKS), number],
  fmt: [text, (x) => int(x) && x >= -1 && x <= 20, oneOf(true, false, '+'), number], date: [text, (x) => Object.hasOwn(DATES, x), int, oneOf(...DATE_PARTS, ...TIME_PARTS), text],
};
function fits(n, want) {
  if (!isExpr(n)) return false;
  if (n[0] === 'join') return want === text && n.length > 1 && n.slice(1).every((x) => fits(x, text));
  if (!Object.hasOwn(RULES, n[0])) return false;
  const [gives, ...args] = RULES[n[0]];
  return gives === want && n.length === args.length + 1 && args.every((a, i) => (typeof a === 'string' ? fits(n[i + 1], a) : a(n[i + 1])));
}
const isCond = (c) => isExpr(c) && c.length === 4 && int(c[3]) && c[3] >= 0 && (
  c[0] === 'blank' || (['is', 'has', 'starts', 'ends'].includes(c[0]) && str(c[1])) || (c[0] === 'count' && kind(c[1]) && int(c[2])) ||
  (c[0] === 'split' && str(c[1]) && c[1] !== '' && int(c[2])) || (['under', 'over'].includes(c[0]) && finite(c[1])) || (c[0] === 'above' && int(c[1]) && c[1] >= 0));

/** True if a value read from a file is a well-formed program, so it is safe to run and to export. */
export function checkProgram(ast) {
  if (isExpr(ast) && ast[0] === 'if') {
    return ast.length === 3 && isExpr(ast[1]) && ast[1].every((b) => isExpr(b) && b.length === 2 && isCond(b[0]) && fits(b[1], text)) && (ast[2] === null || fits(ast[2], text));
  }
  return fits(ast, text);
}
