import { parseCSV, sniff, writeCSV } from '../src/csv.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const PAGE = 200;

const SAMPLES = {
  Names: ['Smith, A.', ['Ann Smith', 'Bob Jones', 'Cy B. Lee', 'Dee Ray', 'Eve Marie Fox', 'Raj Patel']],
  Dates: ['Fri 14 Mar', ['2025-03-14', '2025-04-02', '2024-12-25', '2025-01-01', '2025-11-30']],
  'Log lines': ['ann: 230 ms', ['2025-01-03 12:44:01 INFO user=ann path=/home took 230ms', '2025-01-03 12:44:07 WARN user=bob path=/cart took 1841ms', '2025-01-03 12:45:22 INFO user=cy path=/ took 12ms', '2025-01-03 12:46:10 ERROR user=dee path=/pay/4 took 30001ms']],
  'Order lines': ['3 × Mug = $25.50', ['item\tqty\tprice', 'Mug\t3\t8.50', 'Notebook\t10\t4.25', 'Desk lamp\t2\t39.00', 'Pen\t144\t0.35']],
  'Code names': ['user_first_name', ['userFirstName', 'createdAt', 'orderLineItems', 'httpStatusCode', 'isActive']],
  'Phone numbers': ['415-555-0132', ['(415) 555-0132', '212.555.0187', '+1 646 555 0101', '7185550199', '1-303-555-0170']],
};

let raw = '', sep = ',', tableFile = '', name = 'results';
let heads = [], rows = [], examples = {}, result = null, code = null, shown = PAGE, painted = new Map();

// ---- The engine runs in a worker so typing never stutters ----
const worker = new Worker(URL.createObjectURL(new Blob([$('engine').textContent], { type: 'text/javascript' })));
let busy = false, queued = false, version = 0, slow = 0;
const idle = []; // called once the engine has caught up
function relearn() {
  if (busy) { queued = true; return; }
  if (!Object.keys(examples).length) { result = code = null; paint(); return; }
  busy = true;
  $('status').className = '';
  slow = setTimeout(() => { $('status').textContent = 'Working…'; }, 250);
  const sent = version;
  worker.onmessage = ({ data }) => {
    clearTimeout(slow);
    busy = false;
    if (queued) { queued = false; relearn(); } else {
      if (sent === version) ({ result, code } = data);
      paint();
    }
    if (!busy) idle.splice(0).forEach((f) => f());
  };
  worker.postMessage({ rows, examples, heads });
}
/** Finish what is being typed and any work in progress, so that nothing out of date is copied or saved. False if there is no result. */
async function settled() {
  commit();
  if (busy) await new Promise((done) => idle.push(done));
  return Boolean(result && !result.error);
}
worker.onerror = (e) => { clearTimeout(slow); busy = queued = false; result = code = null; paint(); idle.splice(0).forEach((f) => f()); $('status').className = 'bad'; $('status').textContent = `Something went wrong: ${e.message}`; };

// ---- Loading data ----
/** Show the text as a table. `table` is 'csv' or 'tsv' for such a file. Leaves everything as it was and returns nothing if it cannot. */
function load(text, table, example) {
  if (text.includes('\0')) return problem('That is not a text file. Save a spreadsheet as CSV first, then open it here.');
  if (!text.trim()) return problem('Paste a list or open a file first.');
  const clean = text.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n').replace(/\n+$/, ''), by = table === 'tsv' || (!table && clean.split('\n', 1)[0].includes('\t')) ? '\t' : sniff(clean); // copied cells are split by tabs, whatever else is in them
  let cells = [];
  try { cells = parseCSV(clean, by).slice(0, 50); } catch (e) { if (table) return problem(e.message); }
  if (table && cells.length < 2) return problem('That file has no rows below its headings.');
  problem('');
  [raw, sep, tableFile] = [clean, by, table];
  const even = cells.length > 1 && cells.every((r) => r.length > 1);
  $('splitBox').hidden = !table && !even;
  $('split').checked = Boolean(table) || (even && sep === '\t');
  $('heads').checked = Boolean(table) || looksLikeHeads(cells);
  $('start').hidden = true;
  $('work').hidden = $('tag').hidden = false;
  arrange();
  if (example !== undefined) { examples[0] = example; relearn(); }
  painted.get(0)?.input.focus();
  return true;
}
const looksLikeHeads = ([first, second]) => {
  return Boolean(second) && first.length > 1 && !first.some((c) => /[0-9]/.test(c)) && second.some((c) => /[0-9]/.test(c));
};
function problem(text) {
  $('problem').textContent = text;
  if (text && !$('work').hidden) { $('status').className = 'bad'; $('status').textContent = text; }
}

function arrange() {
  const split = $('split').checked;
  $('headBox').hidden = !split;
  rows = split ? parseCSV(raw, sep) : raw.split('\n').map((l) => [l]);
  const width = rows.reduce((m, r) => Math.max(m, r.length), 1);
  heads = split && $('heads').checked ? rows.shift() : split ? [] : ['text'];
  heads = Array.from({ length: width }, (_, i) => heads[i]?.trim() || `column ${i + 1}`);
  rows = rows.map((r) => (r.length < width ? [...r, ...Array(width - r.length).fill('')] : r));
  reset();
}
function reset() {
  clearTimeout(typing);
  typing = 0; touched = onlyRows = null;
  examples = {}; result = code = null; shown = PAGE; version++;
  $('only').checked = false;
  $('thead').replaceChildren(el('tr', {}, el('th', { className: 'n', textContent: '#', scope: 'col' }), ...heads.map((h) => el('th', { textContent: h === 'text' && heads.length === 1 ? 'Your list' : h, scope: 'col' })), el('th', { className: 'out', textContent: 'Should become', scope: 'col' })));
  paint();
}

// ---- The table ----
let onlyRows = null; // the rows to check, chosen when the box is ticked, so that a row does not vanish while it is being answered
function visible() {
  const all = onlyRows ?? rows.map((_, i) => i);
  return [all.slice(0, shown), all.length];
}
function buildRow(i) {
  const input = el('input', { autocomplete: 'off', spellcheck: false });
  input.dataset.row = i;
  const mark = el('span', { className: 'mark' }), forget = el('button', { type: 'button', textContent: '×', title: 'Forget this example' });
  forget.setAttribute('aria-label', `Forget the example in row ${i + 1}`);
  forget.onclick = () => { delete examples[i]; changed(); input.focus(); };
  const tr = el('tr', {}, el('td', { className: 'n', textContent: i + 1 }), ...rows[i].map((c) => el('td', { className: 'src', textContent: c })), el('td', { className: 'out' }, el('div', { className: 'cell' }, mark, input, forget)));
  return { tr, input, mark };
}
function changed() { version++; relearn(); }

// A text box cannot hold a line break, so it is shown as ↵, unless the list has that character itself.
const toBox = (s) => s.replace(/\n/g, '↵'), fromBox = (s) => (raw.includes('↵') ? s : s.replace(/↵/g, '\n'));
let typing = 0, touched = null; // touched: the box being typed in, which results must not overwrite
/** Save what is being typed. An empty box means "not answered yet"; Enter on an empty box means "should be blank". */
function commit() {
  if (!typing) return;
  clearTimeout(typing);
  typing = 0;
  const i = Number(touched.dataset.row), value = fromBox(touched.value);
  if (value) examples[i] = value; else delete examples[i];
  changed();
}
$('tbody').addEventListener('focusout', () => { commit(); touched = null; setTimeout(paint); });
$('tbody').addEventListener('input', (e) => {
  touched = e.target;
  clearTimeout(typing);
  typing = setTimeout(commit, 180);
});
$('tbody').addEventListener('keydown', (e) => {
  if (e.target.tagName !== 'INPUT' || e.isComposing) return;
  const i = Number(e.target.dataset.row), [list] = visible(), go = (k) => { const p = painted.get(k); if (p) { p.input.focus(); p.input.select(); } };
  if (e.key === 'Enter') {
    e.preventDefault();
    clearTimeout(typing);
    typing = 0;
    // A box nobody typed in holds a suggestion. While the engine is still working it may be out of date, so Enter only moves on.
    const value = touched === e.target ? fromBox(e.target.value) : !result || result.error || busy ? examples[i] : examples[i] ?? result.results?.[i].out ?? '';
    if (examples[i] !== value) { examples[i] = value; changed(); }
    go(list[list.indexOf(i) + 1]);
  } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); go(list[list.indexOf(i) + (e.key === 'ArrowDown' ? 1 : -1)]); }
});

function paint() {
  const [list, total] = visible(), body = $('tbody'), focused = document.activeElement?.dataset?.row;
  const same = list.length === painted.size && list.every((i) => painted.has(i)) && painted.get(list[0])?.tr.childElementCount === heads.length + 2 && painted.source === rows;
  if (!same) {
    painted = new Map(list.map((i) => [i, buildRow(i)]));
    painted.source = rows;
    body.replaceChildren(...[...painted.values()].map((p) => p.tr));
    if (focused !== undefined) painted.get(Number(focused))?.input.focus();
  }
  for (const [i, { tr, input, mark }] of painted) {
    const r = result?.results[i], given = i in examples;
    tr.className = given ? 'given' : r && !r.sure ? 'check' : '';
    mark.textContent = given ? '♠\ufe0e' : r && !r.sure ? '♦\ufe0e' : '';
    mark.title = given ? 'Your example' : r && !r.sure ? 'Worth checking' : '';
    const value = toBox(given ? examples[i] : r?.out ?? '');
    input.setAttribute('aria-label', `Row ${i + 1}, ${rows[i].join(', ').slice(0, 120)}, should become${given ? ' (your example)' : r && !r.sure ? ' (worth checking)' : ''}`);
    if (input.value !== value && !(document.activeElement === input && touched === input)) {
      input.value = value;
      if (document.activeElement === input) input.select();
    }
    input.placeholder = given ? '(blank)' : !result ? (i === list[0] ? 'Type what this should become' : '') : r?.out === null ? 'can’t tell' : '';
  }
  $('more').hidden = total <= list.length;
  $('moreBtn').textContent = `Show more rows (${(total - list.length).toLocaleString()} left)`;
  paintSide();
}

const ERRORS = {
  long: 'That row has over 4,000 characters, which is too long to learn from. Try a shorter row.',
  unsolved: 'No rule fits all of your examples. Check them for typos, or remove the last one.',
  conflict: (r) => `Rows ${r.rows.map((i) => i + 1).join(' and ')} are the same but have different answers, so no rule can fit both.`,
};
let asked = null, question = ''; // the row being asked about, and everything the question shows
function paintSide() {
  const status = $('status'), error = result?.error;
  // Half an answer in the box belongs to the row it was typed for, so that question stays until it is sent.
  const ask = !result || error ? null : $('answer').value && asked !== null && !(asked in examples) ? asked : result.ask;
  status.className = error ? 'bad' : '';
  status.textContent = !result ? '' : error ? (typeof ERRORS[error] === 'function' ? ERRORS[error](result) : ERRORS[error]) : result.unsure ? `${result.unsure.toLocaleString()} of ${rows.length.toLocaleString()} rows to check` : 'Every row looks certain';
  $('onlyBox').hidden = !result?.unsure && !$('only').checked;
  const options = ask === null ? [] : result.results[ask].options ?? [], now = JSON.stringify([ask, options, rows[ask]]);
  // Only a new question replaces the buttons: swapping them at every repaint would lose a click halfway through.
  if (now !== question) {
    const inside = $('ask').contains(document.activeElement);
    $('ask').hidden = ask === null;
    if (ask !== asked) $('answer').value = '';
    [asked, question] = [ask, now];
    $('askTitle').textContent = options.length ? `Row ${ask + 1}: which is right?` : `Row ${ask + 1}: what should this become?`;
    $('what').textContent = ask === null ? '' : rows[ask].join(' | ');
    $('choices').replaceChildren(...options.map((o) => el('button', { type: 'button', textContent: o || '(blank)', onclick: () => answer(ask, o) })));
    if (inside && (ask === null || document.activeElement !== $('answer'))) (ask === null ? $('copy') : $('choices').firstChild ?? $('answer')).focus();
  }
  const steps = result && !error ? code.steps : null;
  $('steps').replaceChildren(...(steps ? steps.flatMap(({ when, parts }) => [...(when ? [el('h3', { textContent: when })] : []), parts.length > 1 ? el('ol', {}, ...parts.map((p) => el('li', { textContent: p }))) : el('p', { textContent: parts[0][0].toUpperCase() + parts[0].slice(1) })])
    : [el('p', { className: 'quiet', textContent: error ? 'No rule yet.' : 'Type one answer in the table and the rule appears here.' })]));
  $('take').hidden = !steps;
  $('copy').disabled = $('save').disabled = !steps;
  if (steps) $('code').textContent = code[$('lang').value];
}
function answer(row, value) { commit(); examples[row] = value; $('answer').value = ''; changed(); }

// ---- Taking results away ----
async function copy(text, button) {
  let ok = true;
  try { await navigator.clipboard.writeText(text); } catch {
    const t = el('textarea', { value: text });
    document.body.append(t); t.select();
    ok = document.execCommand('copy');
    t.remove();
  }
  const was = button.dataset.label ??= button.textContent;
  button.textContent = ok ? 'Copied' : 'Could not copy';
  setTimeout(() => { button.textContent = was; }, 1500);
}
function download(text, file) {
  const a = el('a', { href: URL.createObjectURL(new Blob([text], { type: 'text/plain' })), download: file });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const outputs = () => result.results.map((r) => r.out ?? '');

$('copy').onclick = async () => { if (await settled() && result) copy(outputs().join('\n'), $('copy')); };
$('save').onclick = async () => {
  if (!await settled() || !result) return;
  if (heads.length === 1 && !$('split').checked) return download(outputs().join('\n') + '\n', `${name}.txt`);
  const out = outputs();
  download(writeCSV([[...heads, 'result'], ...rows.map((r, i) => [...r, out[i]])]), `${name}.csv`);
};
$('copyCode').onclick = async () => { if (await settled()) copy($('code').textContent, $('copyCode')); };
$('saveCode').onclick = async () => { if (await settled()) download($('code').textContent, { py: 'transform.py', js: 'transform.mjs', rule: 'rule.json' }[$('lang').value]); };
$('lang').onchange = paintSide;
$('again').onclick = async () => {
  if (!await settled()) return;
  const out = outputs();
  if (heads.length === 1 && !$('split').checked) heads = ['original'];
  rows = rows.map((r, i) => [...r, out[i]]);
  heads = [...heads, `result ${heads.filter((h) => /^result [0-9]+$/.test(h)).length + 1}`];
  $('split').checked = true;
  $('splitBox').hidden = $('headBox').hidden = true; // the table is no longer just the pasted text
  reset();
  painted.get(0)?.input.focus();
};
$('answer').onblur = () => { if (!$('answer').value && result?.results?.[asked]?.sure) paintSide(); }; // the question was only held for what was typed
$('other').onsubmit = (e) => { e.preventDefault(); if ($('answer').value) answer(asked, fromBox($('answer').value)); };
$('split').onchange = arrange;
$('heads').onchange = () => {
  const by = $('heads').checked ? -1 : 1, kept = Object.entries(examples).map(([i, v]) => [Number(i) + by, v]).filter(([i]) => i >= 0);
  arrange();
  examples = Object.fromEntries(kept);
  changed();
};
$('only').onchange = async () => {
  const ready = settled();
  touched = null;
  // Someone who has started typing in the meantime keeps the full table.
  if ($('only').checked && (!await ready || touched)) $('only').checked = false;
  onlyRows = $('only').checked ? rows.map((_, i) => i).filter((i) => !result.results[i].sure) : null;
  shown = PAGE;
  paint();
};
$('moreBtn').onclick = () => { shown += PAGE * 5; paint(); };
$('back').onclick = () => { version++; result = code = null; problem(''); $('text').value = raw; $('work').hidden = $('tag').hidden = true; $('start').hidden = false; $('text').focus(); };
$('paste').onsubmit = (e) => { e.preventDefault(); const same = $('text').value === raw; if (load($('text').value, same ? tableFile : '') && !same) name = 'results'; };
$('open').onclick = () => $('file').click();
async function openFile(file) {
  if (!file) return;
  let bytes, text;
  try { bytes = await file.arrayBuffer(); } catch { return problem('That file could not be read.'); }
  // Excel on Windows still saves CSV in the old Windows encoding.
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { text = new TextDecoder('windows-1252').decode(bytes); }
  if (load(text, /\.(csv|tsv)$/i.exec(file.name)?.[1].toLowerCase() ?? '')) name = file.name.replace(/\.[^.]*$/, '') + '-results';
}
$('file').onchange = () => { openFile($('file').files[0]); $('file').value = ''; };
addEventListener('dragover', (e) => { e.preventDefault(); document.body.classList.add('drop'); });
addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('drop'); });
addEventListener('drop', (e) => { e.preventDefault(); document.body.classList.remove('drop'); openFile(e.dataTransfer.files[0]); });
for (const [label, [example, list]] of Object.entries(SAMPLES)) $('samples').append(el('button', { type: 'button', textContent: label, onclick: () => { name = 'results'; load(list.join('\n'), '', example); } }));
