import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, lstatSync, mkdtempSync, readFileSync, readdirSync, renameSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const bin = resolve('bin/followsuit.mjs'), dir = mkdtempSync(join(tmpdir(), 'followsuit-cli-'));
const go = (args, input = '', cwd = dir) => spawnSync(process.execPath, [bin, ...args], { cwd, input, encoding: 'utf8', env: { ...process.env, XDG_STATE_HOME: join(dir, 'state') } });
const file = (name, text) => { writeFileSync(join(dir, name), text); return name; };
const folder = (...names) => { const d = mkdtempSync(join(dir, 'files-')); names.forEach((n, i) => { writeFileSync(join(d, n), n); utimesSync(join(d, n), 1.7e9 + i, 1.7e9 + i); }); return d; };
const contents = (d) => Object.fromEntries(readdirSync(d).sort().map((n) => [n, readFileSync(join(d, n), 'utf8')]));
const names = file('names.txt', 'Ann Smith\nBob Jones\nCy B. Lee\n');

test('a file, a pipe, and a second example', () => {
  assert.equal(go([names, 'Smith, A.']).stdout, 'Smith, A.\nJones, B.\nLee, C.\n');
  assert.equal(go(['Smith, A.'], 'Ann Smith\r\nBob Jones\r\n').stdout, 'Smith, A.\r\nJones, B.\r\n');
  const r = go([names, 'Smith', '3=Lee', '--strict']);
  assert.deepEqual([r.status, r.stdout], [0, 'Smith\nJones\nLee\n']);
});

test('unsure lines are named, and --strict prints nothing', () => {
  assert.match(go([names, 'Smith']).stderr, /Check 1 line \(3\)\. To settle it, add an example for line 3: 3="…"/);
  const r = go([names, 'Smith', '--strict']);
  assert.deepEqual([r.status, r.stdout], [3, '']);
});

test('CSV: add a column, refill it, choose columns', () => {
  file('o.csv', '\ufeffname,qty,price\nAnn,3,2.50\n"Lee, Bob",10,1.25\n');
  const added = go(['o.csv', '7.50', '--as', 'total', '-q']).stdout;
  assert.equal(added, '\ufeffname,qty,price,total\nAnn,3,2.50,7.50\n"Lee, Bob",10,1.25,12.50\n');
  file('o2.csv', added);
  assert.equal(go(['o2.csv', 'ANN', '--from', 'name', '--as', 'total', '-q']).stdout, '\ufeffname,qty,price,total\nAnn,3,2.50,ANN\n"Lee, Bob",10,1.25,"LEE, BOB"\n');
  assert.match(go(['o.csv', 'x', '--from', 'nope']).stderr, /no column called nope. Columns: name, qty, price/);
});

test('CSV: nothing in the file is lost or misread', () => {
  file('r.csv', 'name,result\nann lee,PASS\nbob ray,FAIL\n');
  assert.match(go(['r.csv', 'Ann']).stderr, /already a column called result/);
  assert.equal(go(['r.csv', 'Ann', '--from', 'name', '--as', 'result', '-q']).stdout, 'name,result\nann lee,Ann\nbob ray,Bob\n');
  file('t.tsv', 'City, State\tCount\r\nAustin, TX\t5\r\nReno, NV\t7\r\n');
  assert.equal(go(['t.tsv', 'Austin', '-q']).stdout, 'City, State\tCount\tresult\r\nAustin, TX\t5\tAustin\r\nReno, NV\t7\tReno\r\n');
  file('cr.csv', '"First\nname",Last\r\nAnn,Lee\r\n');
  assert.equal(go(['cr.csv', 'LEE', '-q']).stdout, '"First\nname",Last,result\r\nAnn,Lee,LEE\r\n');
  file('one.csv', 'name\nann lee\n\nbob ray\n');
  assert.equal(go(['one.csv', 'Ann', '-q']).stdout, 'name,result\nann lee,Ann\n,\nbob ray,Bob\n');
  writeFileSync(join(dir, 'latin.csv'), Buffer.from('city\nOrl\xe9ans\n', 'latin1'));
  assert.match(go(['latin.csv', 'x']).stderr, /not UTF-8/);
  file('open.csv', 'a,b\n1,"two\n3,4\n');
  assert.match(go(['open.csv', 'x']).stderr, /Row 1 has a quote that is never closed/);
});

test('a saved rule finds its columns by name', () => {
  file('fl.csv', 'first,last\nAnn,Lee\nBob,Ray\n');
  go(['fl.csv', 'ann.lee', '--save', 'fl.json', '-q']);
  file('lf.csv', 'last,id,first\nFox,7,Eve\n');
  assert.equal(go(['lf.csv', '--use', 'fl.json', '-q']).stdout, 'last,id,first,result\nFox,7,Eve,eve.fox\n');
  file('xy.csv', 'x,y\nEve,Fox\n');
  assert.match(go(['xy.csv', '--use', 'fl.json']).stderr, /made for the columns first, last\. Using x, y in their place/);
});

test('leaving lines out', () => {
  assert.equal(go(['disk full', '2=', '--drop-blank', '-q'], 'ERROR disk full\nINFO ok\nERROR net down\n').stdout, 'disk full\nnet down\n');
});

test('exported programs run by themselves', () => {
  file('t.py', go([names, 'smith.a@x.org', '--code', 'py']).stdout);
  assert.equal(execFileSync('python3', ['t.py'], { cwd: dir, input: 'Dee Ray\n', encoding: 'utf8' }), 'ray.d@x.org\n');
  file('t.mjs', go([names, 'smith.a@x.org', '--code', 'js']).stdout);
  assert.equal(execFileSync(process.execPath, ['-e', 'import("./t.mjs").then((m) => console.log(m.transform("Dee Ray")))'], { cwd: dir, encoding: 'utf8' }), 'ray.d@x.org\n');
});

test('saving a rule and using it later', () => {
  go([names, 'Smith, A.', '--save', 'rule.json', '-q']);
  assert.equal(go(['--use', 'rule.json', '-q'], 'Dee Ray\n\nEve Fox\n').stdout, 'Ray, D.\n\nFox, E.\n');
  file('bad.json', '{"followsuit":1,"columns":["text"],"program":["constructor","x"]}');
  assert.match(go(['--use', 'bad.json'], 'x\n').stderr, /not a followsuit rule/);
});

test('JSON output', () => {
  const r = JSON.parse(go([names, 'Smith', '--json']).stdout);
  assert.equal(r.ask, 3);
  assert.deepEqual(r.results[1], { out: 'Jones', sure: true });
  assert.ok(r.results[2].options.length > 1);
});

test('mistakes get a plain message', () => {
  for (const [args, input, want] of [[['nofile.txt', 'x'], '', /no file called nofile.txt/], [[names, '9=x'], '', /no line 9: the input has 3 lines/], [[names, 'a', 'b'], '', /Line 1 has two examples/],
    [[names, 'x', '--as', 'y'], '', /--as are for CSV/], [[names, 'x', '--nope'], '', /Unknown option/], [[names, 'x', '--code', 'rb'], '', /py or js/], [['x', '2=y'], 'same\nsame\n', /Two identical lines/], [['rename'], '', /Which files/]]) {
    const r = go(args, input);
    assert.equal(r.status, 1);
    assert.match(r.stderr, want);
    assert.doesNotMatch(r.stderr, /\n {4}at /);
  }
});

test('rename: preview, rename, undo', () => {
  const d = folder('IMG_2031.jpg', 'IMG_2032.jpg', 'IMG_2040.jpg'), before = contents(d);
  const preview = go(['rename', 'IMG_2031.jpg', 'IMG_2032.jpg', 'IMG_2040.jpg', '--to', 'beach-2031.jpg'], '', d);
  assert.match(preview.stdout, /IMG_2040\.jpg {2}→ {2}beach-2040\.jpg/);
  assert.match(preview.stderr, /This was a preview/);
  assert.deepEqual(contents(d), before);
  go(['rename', 'IMG_2031.jpg', 'IMG_2032.jpg', 'IMG_2040.jpg', '--to', 'beach-2031.jpg', '--yes'], '', d);
  assert.deepEqual(contents(d), { 'beach-2031.jpg': 'IMG_2031.jpg', 'beach-2032.jpg': 'IMG_2032.jpg', 'beach-2040.jpg': 'IMG_2040.jpg' });
  assert.match(go(['undo']).stderr, /Put 3 files back/);
  assert.deepEqual(contents(d), before);
  assert.match(go(['undo']).stderr, /no rename to undo/);
});

test('rename never loses a file', () => {
  const swap = folder('a1.txt', 'a2.txt');
  go(['rename', 'a1.txt', 'a2.txt', '--to', 'a2.txt', '--to', '2=a1.txt', '--yes'], '', swap);
  assert.deepEqual(contents(swap), { 'a1.txt': 'a2.txt', 'a2.txt': 'a1.txt' });
  const clash = folder('x1.txt', 'x2.txt'), both = go(['rename', 'x1.txt', 'x2.txt', '--to', 'x.txt', '--to', '2=X.txt', '--yes'], '', clash);
  assert.match(both.stderr, /would both become/);
  const taken = folder('b1.txt', 'keep.txt'), hit = go(['rename', 'b1.txt', '--to', 'keep.txt', '--yes'], '', taken);
  assert.match(hit.stderr, /keep\.txt already exists/);
  const path = folder('c1.txt'), out = go(['rename', 'c1.txt', '--to', '../c1.txt', '--yes'], '', path);
  assert.match(out.stderr, /cannot be a file name/);
  for (const [d, n] of [[clash, 2], [taken, 2], [path, 1]]) assert.equal(Object.entries(contents(d)).filter(([k, v]) => k === v).length, n);
});

test('undo: a missing file, a change of case, a failed rename, a crash halfway', () => {
  const three = folder('n1.txt', 'n2.txt', 'n3.txt');
  go(['rename', 'n1.txt', 'n2.txt', 'n3.txt', '--to', 'photo-1.txt', '-y'], '', three);
  renameSync(join(three, 'photo-2.txt'), join(three, 'elsewhere'));
  const part = go(['undo']);
  assert.deepEqual([part.status, readdirSync(three).sort()], [1, ['elsewhere', 'n1.txt', 'n3.txt']]);
  renameSync(join(three, 'elsewhere'), join(three, 'photo-2.txt')); // it turns up again
  assert.equal(go(['undo']).status, 0);
  assert.deepEqual(contents(three), { 'n1.txt': 'n1.txt', 'n2.txt': 'n2.txt', 'n3.txt': 'n3.txt' });
  assert.match(part.stderr, /Put 2 files back[^]*photo-2\.txt \(it was n2\.txt\)/);

  const shout = folder('IMG_1.JPG');
  go(['rename', 'IMG_1.JPG', '--to', 'img_1.jpg', '-y'], '', shout);
  assert.deepEqual(readdirSync(shout), ['img_1.jpg']);
  go(['undo']);
  assert.deepEqual(readdirSync(shout), ['IMG_1.JPG']);

  const good = folder('p1.txt'), locked = folder('q1.txt', 'q2.txt');
  go(['rename', 'p1.txt', '--to', 'r1.txt', '-y'], '', good);
  chmodSync(locked, 0o500);
  if (process.getuid() !== 0) assert.match(go(['rename', 'q1.txt', 'q2.txt', '--to', 'q2.txt', '--to', '2=q1.txt', '-y'], '', locked).stderr, /Nothing was renamed/);
  chmodSync(locked, 0o700);
  assert.match(go(['undo']).stderr, /Put 1 file back/);
  assert.deepEqual([contents(good), contents(locked)], [{ 'p1.txt': 'p1.txt' }, { 'q1.txt': 'q1.txt', 'q2.txt': 'q2.txt' }]);

  // Swapping s1 and s2, stopped at every possible moment.
  for (const moves of [[], [['s1', 't0']], [['s1', 't0'], ['s2', 't1']], [['s1', 't0'], ['s2', 't1'], ['t0', 's2']], [['s1', 't0'], ['s2', 't1'], ['t0', 's2'], ['t1', 's1']]]) {
    const d = folder('s1', 's2'), at = (n) => join(d, n), ino = (n) => lstatSync(at(n)).ino;
    const files = [{ from: at('s1'), to: at('s2'), temp: at('t0'), ino: ino('s1') }, { from: at('s2'), to: at('s1'), temp: at('t1'), ino: ino('s2') }];
    for (const [a, b] of moves) renameSync(at(a), at(b));
    writeFileSync(join(dir, 'state/followsuit/last-rename.json'), JSON.stringify({ finished: false, files }));
    go(['undo']);
    assert.deepEqual(contents(d), { s1: 's1', s2: 's2' }, JSON.stringify(moves));
  }
  // A rename a1 -> a2 -> a3 stopped halfway, then its undo stopped as well.
  const twice = folder('a1', 'a2'), p = (n) => join(twice, n), one = lstatSync(p('a1')).ino, two = lstatSync(p('a2')).ino;
  renameSync(p('a1'), p('old0'));
  renameSync(p('a2'), p('new1'));
  file('state/followsuit/last-rename.json', JSON.stringify({ finished: false, files: [{ from: p('a1'), to: p('a2'), at: p('old0'), temp: p('new0'), ino: one }, { from: p('a2'), to: p('a3'), at: p('a2'), temp: p('new1'), ino: two }] }));
  go(['undo']);
  assert.deepEqual(contents(twice), { a1: 'a1', a2: 'a2' });
  file('state/followsuit/last-rename.json', '{');
  assert.match(go(['undo']).stderr, /record is damaged/);
});

test('rename: --strict renames nothing when unsure, and other options are refused', () => {
  const d = folder('a one.txt', 'b two.txt', 'c d three.txt'), before = contents(d), all = readdirSync(d).sort();
  const strict = go(['rename', ...all, '--to', 'one.txt', '--strict', '-y'], '', d);
  assert.deepEqual([strict.status, strict.stdout], [3, '']);
  assert.match(go(['rename', ...all, '--use', 'nope.json', '-y'], '', d).stderr, /--use does not work with rename/);
  assert.deepEqual(contents(d), before);
});

test('escape codes in the data do not reach the terminal through notes', () => {
  file('esc.csv', 'a\x1b[31m,b\n1,2\n');
  assert.ok(!go(['esc.csv', 'x', '--from', 'zzz']).stderr.includes('\x1b'));
  const r = go(['x\x1b[31m'], 'a\x1b[31m\nb\x1b[31m\n');
  assert.ok(!r.stderr.includes('\x1b'));
});

test('it asks questions on a terminal', () => {
  const script = `import os, pty, sys, time
pid, fd = pty.fork()
if pid == 0:
    os.execv(sys.argv[1], sys.argv[1:])
seen = b""
asked = [(b"should become: ", b"Smith\\n"), (b"stop asking): ", b"1\\n")]
while True:
    try:
        chunk = os.read(fd, 4096)
    except OSError:
        break
    if not chunk:
        break
    seen += chunk
    if asked and asked[0][0] in seen:
        os.write(fd, asked.pop(0)[1])
sys.stdout.buffer.write(seen)`;
  const r = spawnSync('python3', ['-c', script, process.execPath, bin, names], { cwd: dir, encoding: 'utf8', timeout: 20000 });
  assert.match(r.stdout, /Not sure about 1 line\. Line 3: Cy B\. Lee/);
  assert.match(r.stdout, /Smith\r\nJones\r\nLee\r\n$/);
});
