#!/usr/bin/env node
import { existsSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { ReadStream } from 'node:tty';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { checkProgram, explain, learn, run, toJS, toPython } from '../src/index.js';
import { parseCSV, sniff, writeCSV } from '../src/csv.js';

const HELP = `followsuit: show it one, it does the rest.

  followsuit FILE "what line 1 should become"
  followsuit FILE "for line 1" 5="for line 5"
  some-command | followsuit "what line 1 should become"

  followsuit data.csv "for row 1" --as NAME     add a column (or refill one that exists)
  followsuit rename *.jpg --to "new name for the first file"
  followsuit undo                               put the last rename back

It works out the rule, applies it to every line, and asks about lines it is not sure of.
Give no example and it asks you for one.

Options
  --code py|js     print the rule as a Python or JavaScript program instead
  --save FILE      keep the rule      --use FILE     apply a kept rule, no examples needed
  --from A,B       CSV: only look at these columns
  --as NAME        CSV: name of the column to fill (default: result)
  --csv            treat the input as CSV or TSV with a heading row (automatic for .csv and .tsv)
  --drop-blank     leave out lines whose result is blank
  --strict         print and rename nothing, and exit with status 3, if any line is unsure
  --json           print results, alternatives and the rule as JSON
  -y, --yes        never ask; rename without confirming (unsure files are skipped)
  -q, --quiet      no notes on stderr
  -h, --help       -v, --version
  -                in place of FILE: read what is piped in
`;

class Problem extends Error {}
const stop = (message) => { throw new Problem(message); };
const count = (n, one, many = one + 's') => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
/** Show control characters instead of sending them to the terminal: file names and logs can hold escape codes. */
const safe = (s) => s.replace(/[\x00-\x1f\x7f-\x9f]/g, (c) => (c === '\t' ? '  ' : `\\x${c.charCodeAt(0).toString(16).padStart(2, '0')}`));

/** A line-by-line conversation with the person, even when stdin is a pipe. Null if there is nobody to ask. */
function terminal() {
  if (!process.stderr.isTTY) return null;
  let input = process.stdin, fd = null;
  if (!input.isTTY) {
    try { fd = openSync('/dev/tty', 'r'); input = new ReadStream(fd); } catch { return null; }
  }
  const rl = createInterface({ input, output: process.stderr });
  rl.on('SIGINT', () => { rl.close(); process.stderr.write('\n'); process.exit(130); });
  let open = true;
  const gone = new Promise((done) => rl.once('close', () => { open = false; done(null); }));
  return {
    ask: (text) => (open ? Promise.race([rl.question(text).catch(() => null), gone]) : Promise.resolve(null)),
    get closed() { return !open; },
    close() { rl.close(); if (fd !== null) input.destroy(); },
  };
}

function readExamples(list, rows) {
  const examples = {};
  for (const item of list) {
    const m = /^([0-9]+)=([^]*)$/.exec(item), line = m ? Number(m[1]) : 1;
    if (line < 1 || line > rows) stop(`There is no line ${line}: the input has ${count(rows, 'line')}.`);
    if (line - 1 in examples) stop(`Line ${line} has two examples. Write the others as LINE=TEXT, for example 5="…".`);
    examples[line - 1] = m ? m[2] : item;
  }
  return examples;
}

const REASONS = {
  unsolved: 'No single rule fits those examples. Check them for typos, or try an example that shows the pattern more plainly.',
  conflict: 'Two identical lines were given different results, so no rule can fit both.',
  long: 'An example has over 4,000 characters in one line, which is too long to learn from. Give an example on a shorter line.',
  none: 'It needs at least one example.',
};

/** Learn, and keep asking about the least certain line until the person or the uncertainty runs out. */
async function teach(rows, examples, term, show, noun) {
  if (!Object.keys(examples).length) {
    const first = rows.findIndex((r) => r.some((c) => c.trim()));
    if (first < 0) return null;
    if (!term) stop(`Give an example of what ${noun} 1 should become. See followsuit --help.`);
    const answer = await term.ask(`${show(rows[first])}\n  should become: `);
    if (answer === null) stop('No example given.');
    examples[first] = answer;
  }
  for (;;) {
    const r = learn(rows, examples);
    if (r.error) stop(REASONS[r.error]);
    if (!term || r.ask === null) return r;
    const { options } = r.results[r.ask];
    process.stderr.write(`\nNot sure about ${count(r.unsure, noun)}. ${noun[0].toUpperCase()}${noun.slice(1)} ${r.ask + 1}: ${show(rows[r.ask])}\n`);
    options.forEach((o, i) => process.stderr.write(`  ${i + 1}  ${safe(o) || '(blank)'}\n`));
    const answer = await term.ask(options.length ? '  number, or type the right answer (Enter = 1, Ctrl-D = stop asking): ' : '  type the right answer (Ctrl-D = stop asking): ');
    if (answer === null) { process.stderr.write('\n'); return r; }
    const pick = /^[1-9]$/.test(answer) && options[Number(answer) - 1];
    examples[r.ask] = answer === '' && options.length ? options[0] : pick !== false && pick !== undefined ? pick : answer;
  }
}

function describe(program, columns) {
  return explain(program, { columns }).map(({ when, parts }) => {
    const pad = when ? '    ' : '  ';
    return (when ? `  ${safe(when)}:\n` : '') + parts.map((p, i) => `${pad}${i ? '+ ' : parts.length > 1 ? '  ' : ''}${safe(p)}\n`).join('');
  }).join('');
}

function loadRule(file) {
  let rule;
  try { rule = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { stop(`Cannot read the rule in ${file}: ${e.message}`); }
  let fine = rule?.followsuit === 1 && Array.isArray(rule.columns) && rule.columns.every((c) => typeof c === 'string');
  try { fine &&= checkProgram(rule.program); } catch { fine = false; } // nested too deeply to walk
  return fine ? rule : stop(`${file} is not a followsuit rule.`);
}

async function readStdin() {
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  return Buffer.concat(chunks);
}

async function transform(args, opt) {
  if (args[0] === '-') args.shift();
  else if (args.length && existsSync(args[0]) && statSync(args[0]).isFile()) opt.file = args.shift();
  else if (process.stdin.isTTY) stop(args.length ? `There is no file called ${args[0]}.` : HELP);
  if (opt.code !== undefined && !['py', 'js'].includes(opt.code)) stop('--code takes py or js.');
  const bytes = opt.file ? readFileSync(opt.file) : await readStdin();
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); } catch {
    stop('The input is not UTF-8 text. Save it as UTF-8 first, for example: iconv -f WINDOWS-1252 -t UTF-8 old.csv > new.csv');
  }
  const bom = text.startsWith('\ufeff') ? '\ufeff' : '', eol = /^[^\n]*\r\n/.test(text.slice(0, 1e5).replace(/"(?:[^"]|"")*"/g, '')) ? '\r\n' : '\n';
  text = text.slice(bom.length);
  if (!text) stop(opt.file || !args.length ? 'The input is empty.' : `Nothing was piped in, and there is no file called ${args[0]}.`);
  const csv = opt.csv || /\.(csv|tsv)$/i.test(opt.file ?? '');
  if (!csv && (opt.from || opt.as)) stop('--from and --as are for CSV. Add --csv if this is CSV.');

  const rule = opt.use ? loadRule(opt.use) : null;
  let table, heads = ['text'], use = [0], sep;
  if (csv) {
    sep = /\.tsv$/i.test(opt.file ?? '') ? '\t' : sniff(text);
    try { [heads, ...table] = parseCSV(text, sep); } catch (e) { stop(e.message); }
    if (!heads) stop('The input is empty.');
    const find = (name) => { const i = heads.indexOf(name); return i >= 0 ? i : stop(`There is no column called ${name}. Columns: ${heads.join(', ')}`); };
    if (!opt.as && !opt.code && !opt.json && heads.includes('result')) stop('There is already a column called result. Use --as result to replace what is in it, or --as NAME to add another.');
    const named = rule && new Set(rule.columns).size === rule.columns.length && rule.columns.every((c) => heads.includes(c));
    use = opt.from ? opt.from.split(',').map(find) : named ? rule.columns.map(find) : heads.map((_, i) => i).filter((i) => heads[i] !== opt.as);
  } else {
    table = text.split(/\r?\n/).map((l) => [l]);
    if (table.at(-1)[0] === '') table.pop();
  }
  const rows = table.map((r) => use.map((i) => r[i] ?? '')), columns = use.map((i) => heads[i]);
  const noun = csv ? 'row' : 'line', note = (s) => opt.quiet || process.stderr.write(s);

  let program, results, taught = null, ask = null;
  if (opt.use) {
    if (args.length) stop('--use applies a saved rule, so it takes no examples.');
    if (rule.columns.length !== columns.length) stop(`That rule needs ${count(rule.columns.length, 'column')} (${rule.columns.join(', ')}) but the input has ${columns.length}. Use --from to choose them.`);
    if (csv && !opt.from && columns.some((c, i) => c !== rule.columns[i])) note(`This rule was made for the columns ${safe(rule.columns.join(', '))}. Using ${safe(columns.join(', '))} in their place.\n`);
    program = rule.program;
    results = rows.map((r, i) => { const out = run(program, [...r, String(i + 1)]) ?? (r.every((c) => !c.trim()) ? '' : null); return { out, sure: out !== null, options: [] }; });
  } else {
    const examples = readExamples(args, rows.length);
    const term = opt.yes || opt.json || opt.strict ? null : terminal();
    let r;
    try { r = await teach(rows, examples, term, (row) => safe(row.join(' | ')), noun); } finally { term?.close(); }
    if (!r) return 0;
    ({ program, results, ask } = r);
    taught = Object.keys(examples).length;
  }

  const unsure = results.map((_, i) => i).filter((i) => !results[i].sure), failed = unsure.filter((i) => results[i].out === null);
  if (opt.save) writeFileSync(opt.save, JSON.stringify({ followsuit: 1, columns, program }) + '\n');
  if (opt.json) {
    process.stdout.write(JSON.stringify({ rule: explain(program, { columns }), program, ask: ask === null ? null : ask + 1,
      results: results.map(({ out, sure, options }) => ({ out, sure, ...(sure ? {} : { options }) })) }, null, 1) + '\n');
    return opt.strict && unsure.length ? 3 : 0;
  }
  note(`Rule:\n${describe(program, columns)}`);
  if (unsure.length) {
    const list = unsure.slice(0, 8).map((i) => i + 1).join(', ') + (unsure.length > 8 ? ', …' : '');
    note(`Check ${count(unsure.length, noun)} (${list})${failed.length ? `; ${failed.length === unsure.length ? 'the rule does not fit' : `the rule does not fit ${failed.length} of them`}, so ${failed.length === 1 ? 'it is' : 'they are'} blank` : ''}.${ask !== null ? ` To settle it, add an example for ${noun} ${ask + 1}: ${ask + 1}="…"` : ''}\n`);
    if (opt.strict) return 3;
  }
  if (opt.code) { process.stdout.write((opt.code === 'py' ? toPython : toJS)(program, { columns, examples: taught ?? undefined })); return 0; }
  const keep = results.map((r, i) => i).filter((i) => !opt['drop-blank'] || results[i].out);
  if (csv) {
    const name = opt.as ?? 'result', at = heads.includes(name) ? heads.indexOf(name) : heads.length;
    const fill = (r, v) => { const c = heads.map((_, i) => r[i] ?? ''); c[at] = v; return c.concat(r.slice(heads.length)); };
    process.stdout.write(bom + writeCSV([fill(heads, name), ...keep.map((i) => fill(table[i], results[i].out ?? ''))], sep, eol));
  } else process.stdout.write(keep.map((i) => (results[i].out ?? '') + eol).join(''));
  return 0;
}

const stateFile = () => join(process.env.XDG_STATE_HOME || join(homedir(), '.local', 'state'), 'followsuit', 'last-rename.json');
const inode = (p) => { try { return lstatSync(p).ino; } catch { return null; } };
const exists = (p) => inode(p) !== null;
/** Names as macOS and Windows compare them, where Photo.jpg and photo.jpg are the same file. */
const key = (p) => p.normalize('NFC').toLowerCase();

const saveRecord = (finished, files) => writeFileSync(stateFile(), JSON.stringify({ finished, files: files.map(({ from, to, at, temp, ino }) => ({ from, to, at, temp, ino })) }), { mode: 0o600 });

/**
 * Move every file from `at` to `goal`, by way of a temporary name so that swaps and chains work, putting everything back if one fails.
 * The undo record is written first and holds all the names, so even a crash halfway can be undone.
 */
function renameAll(files) {
  const before = existsSync(stateFile()) ? readFileSync(stateFile()) : null, done = [], stamp = `${process.pid}-${Date.now()}`;
  const move = (a, b) => { renameSync(a, b); done.push([a, b]); };
  files.forEach((f, i) => { f.temp = join(dirname(f.at), `.followsuit-${stamp}-${i}`); f.ino = inode(f.at); });
  mkdirSync(dirname(stateFile()), { recursive: true });
  saveRecord(false, files);
  process.on('SIGINT', () => {}); // finishing takes a moment, stopping halfway leaves a mess
  try {
    for (const f of files) move(f.at, f.temp);
    for (const f of files) { if (exists(f.goal)) throw new Error(`${f.goal} appeared while renaming`); move(f.temp, f.goal); }
  } catch (e) {
    try { for (const [a, b] of done.reverse()) renameSync(b, a); } catch { stop(`Stopped halfway: ${e.message}. Run followsuit undo to put the files back.`); }
    if (before) writeFileSync(stateFile(), before); else unlinkSync(stateFile());
    stop(`Nothing was renamed: ${e.message}`);
  }
}

async function rename(files, opt) {
  const extra = Object.keys(opt).find((o) => !['to', 'yes', 'strict'].includes(o));
  if (extra) stop(`--${extra} does not work with rename.`);
  if (!files.length) stop('Which files? For example: followsuit rename *.jpg --to "beach-001.jpg"');
  const paths = [...new Set(files.map((f) => resolve(f)))];
  const missing = paths.find((p) => !exists(p));
  if (missing) stop(`There is no file called ${missing}.`);
  const stamp = (p) => { const d = lstatSync(p).mtime, z = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}:${z(d.getSeconds())}`; };
  const columns = ['name', 'date changed'], rows = paths.map((p) => [basename(p), stamp(p)]);
  let term = opt.yes ? null : terminal();
  try {
    const { program, results } = await teach(rows, readExamples(opt.to ?? [], rows.length), term, (r) => safe(r[0]), 'file');
    const pairs = [], unsure = [];
    results.forEach((r, i) => {
      if (!r.sure) return unsure.push(rows[i][0]);
      if (!r.out || /[/\\\0]/.test(r.out) || r.out === '.' || r.out === '..') stop(`Nothing was renamed: ${safe(rows[i][0])} would become ${JSON.stringify(r.out)}, which cannot be a file name.`);
      if (r.out !== rows[i][0]) pairs.push([paths[i], join(dirname(paths[i]), r.out)]);
    });
    const moving = new Set(pairs.map(([from]) => key(from))), targets = new Map();
    for (const [from, to] of pairs) {
      if (targets.has(key(to))) stop(`Nothing was renamed: ${safe(basename(from))} and ${safe(basename(targets.get(key(to))))} would both become ${safe(basename(to))}.`);
      targets.set(key(to), from);
      if (exists(to) && !moving.has(key(to))) stop(`Nothing was renamed: ${safe(basename(to))} already exists.`);
    }
    process.stderr.write(`Rule:\n${describe(program, columns)}\n`);
    if (!opt.strict || !unsure.length) for (const [from, to] of pairs) process.stdout.write(`${safe(basename(from))}  →  ${safe(basename(to))}\n`);
    if (unsure.length) process.stderr.write(`\nSkipping ${count(unsure.length, 'file')} it is not sure about: ${unsure.slice(0, 5).map(safe).join(', ')}${unsure.length > 5 ? ', …' : ''}. Add an example with --to LINE="…" to include them.\n`);
    if (opt.strict && unsure.length) { process.stderr.write('Nothing was renamed.\n'); return 3; }
    if (!pairs.length) { process.stderr.write('Nothing to rename.\n'); return 0; }
    if (!opt.yes) {
      if (!term) { process.stderr.write('\nThis was a preview. Add --yes to rename.\n'); return 0; }
      if (term.closed) term = terminal(); // Ctrl-D ended the questions, not the rename
      if (!/^y(es)?$/i.test((await term.ask(`\nRename ${count(pairs.length, 'file')}? [y/N] `)) ?? '')) { process.stderr.write('Nothing was renamed.\n'); return 0; }
    }
    const moves = pairs.map(([from, to]) => ({ from, to, at: from, goal: to }));
    renameAll(moves);
    saveRecord(true, moves);
    process.stderr.write(`Renamed ${count(pairs.length, 'file')}. To put them back: followsuit undo\n`);
    return 0;
  } finally { term?.close(); }
}

function undo() {
  if (!existsSync(stateFile())) stop('There is no rename to undo.');
  let last;
  try { last = JSON.parse(readFileSync(stateFile(), 'utf8')); last.files.length; } catch { stop(`The undo record is damaged: ${stateFile()}`); }
  // After a crash a file can be at any of its three names, and the inode tells which. Otherwise go by name, since saving an edited file can change its inode.
  for (const f of last.files) { f.at = last.finished ? f.to : [f.temp, f.to, f.at, f.from].find((p) => inode(p) === f.ino) ?? f.to; f.goal = f.from; }
  const gone = last.files.filter((f) => !exists(f.at)), back = last.files.filter((f) => exists(f.at) && f.at !== f.goal);
  const moving = new Set(back.map((f) => key(f.at))), taken = back.find((f) => exists(f.goal) && !moving.has(key(f.goal)));
  if (taken) stop(`Nothing was changed: there is a new file at ${taken.goal}.`);
  if (back.length) renameAll(back);
  if (gone.length) saveRecord(last.finished, gone); else unlinkSync(stateFile()); // a drive may only be unplugged
  process.stderr.write(`Put ${count(back.length, 'file')} back.\n`);
  for (const f of gone) process.stderr.write(`Not found, so not put back: ${safe(f.at)} (it was ${safe(basename(f.from))})\n`);
  if (gone.length) process.stderr.write('If it turns up there again, run followsuit undo once more.\n');
  return gone.length ? 1 : 0;
}

async function main() {
  let parsed;
  const flag = { type: 'boolean' }, value = { type: 'string' };
  try {
    parsed = parseArgs({ allowPositionals: true, options: { code: value, save: value, use: value, from: value, as: value, csv: flag, 'drop-blank': flag, strict: flag, json: flag,
      to: { type: 'string', multiple: true }, yes: { type: 'boolean', short: 'y' }, quiet: { type: 'boolean', short: 'q' }, help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' } } });
  } catch (e) { stop(`${e.message}\nAn example that starts with a dash goes after --, or as 1="-…".`); }
  const { values: opt, positionals: args } = parsed;
  if (opt.help) { process.stdout.write(HELP); return 0; }
  if (opt.version) { process.stdout.write(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version + '\n'); return 0; }
  if (args[0] === 'rename') return rename(args.slice(1), opt);
  if (args[0] === 'undo' && args.length === 1) return undo();
  if (opt.to) stop('--to is for followsuit rename.');
  return transform(args, opt);
}

process.stdout.on('error', (e) => { if (e.code === 'EPIPE') process.exit(0); throw e; });
main().then((code) => { process.exitCode = code; }, (e) => {
  const message = e instanceof Problem || (e.code && e.syscall) ? e.message : e.stack;
  process.stderr.write(message.trimEnd().split('\n').map(safe).join('\n') + '\n');
  process.exitCode = 1;
});
