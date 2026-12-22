import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { explain, learn, run, toJS, toPython } from '../src/index.js';
import { parseCSV, sniff, writeCSV } from '../src/csv.js';
import { score } from '../bench/bench.mjs';

const outs = (rows, examples) => learn(rows, examples).results.map((r) => r.out);

for (const [name, rows, examples, want] of [
  ['names', ['Ann Smith', 'Bob Jones', 'Cy B. Lee'], { 0: 'Smith, A.' }, ['Smith, A.', 'Jones, B.', 'Lee, C.']],
  ['dates', ['03/04/2024', '25/12/2023'], { 0: '3 April 2024' }, ['3 April 2024', '25 December 2023']],
  ['adding days', ['2024-01-30', '2024-02-28', '2023-12-31'], { 0: '2024-02-29', 2: '2024-01-30' }, ['2024-02-29', '2024-03-29', '2024-01-30']],
  ['days between', [['2024-02-27', '2024-03-02'], ['2023-12-28', '2024-01-04']], { 0: '4' }, ['4', '7']],
  ['adding minutes', [['10:15', '45'], ['23:50', '25']], { 0: '11:00' }, ['11:00', '00:15']],
  ['case styles', ['fooBarBaz', 'helloWorldAgain'], { 0: 'foo_bar_baz' }, ['foo_bar_baz', 'hello_world_again']],
  ['multiplying columns', [['Ann', '3', '2.50'], ['Bob', '10', '1.25']], { 0: '7.50' }, ['7.50', '12.50']],
  ['row totals', [['Lee', '8', '8', '8'], ['Sam', '0', '7.5', '8']], { 0: '24h', 1: '15.5h' }, ['24h', '15.5h']],
  ['unit conversion', ['10 in', '20 in', '35 in'], { 0: '25.4 cm' }, ['25.4 cm', '50.8 cm', '88.9 cm']],
  ['row numbers', ['a.txt', 'b.md'], { 0: '1. a.txt' }, ['1. a.txt', '2. b.md']],
  ['keeping some lines', ['ERROR disk full', 'INFO ok', 'ERROR net down', 'WARN x'], { 0: 'disk full', 1: '' }, ['disk full', '', 'net down', '']],
  ['other alphabets', ['Привет мир', 'Добрый день'], { 0: 'МИР' }, ['МИР', 'ДЕНЬ']],
  ['a plus or minus sign', [['100', '112'], ['90', '84'], ['50', '50.5']], { 0: '+12', 1: '-6' }, ['+12', '-6', '+1']],
  ['a discount', [['80', '25'], ['200', '10']], { 0: '60.00' }, ['60.00', '180.00']],
  ['counting both ends', [['2025-01-06', '2025-01-10'], ['2025-02-03', '2025-02-03']], { 0: '5', 1: '1' }, ['5', '1']],
  ['cutting text off', ['the quick brown fox jumps', 'pack my box with five dozen jugs'], { 0: 'the quick brow…' }, ['the quick brow…', 'pack my box wi…']],
  ['blank rows stay blank', ['ab', '', 'cd'], { 0: 'AB' }, ['AB', '', 'CD']],
]) test(name, () => assert.deepEqual(outs(rows, examples), want));

test('it asks about the row that could go two ways, and offers the right answer', () => {
  const r = learn(['Ann Smith', 'Bob Jones', 'Cy B. Lee', 'Dee Ray'], { 0: 'Smith' });
  assert.equal(r.ask, 2);
  assert.deepEqual(r.results.map((x) => x.sure), [true, true, false, true]);
  assert.ok(r.results[2].options.includes('Lee') && r.results[2].options.includes('B'));
});

test('a value it has never seen is not forced into a known category', () => {
  const r = learn(['M', 'F', 'F', 'M', 'X'], { 0: 'Male', 1: 'Female' });
  assert.deepEqual(r.results.map((x) => x.out), ['Male', 'Female', 'Female', 'Male', null]);
  assert.equal(r.ask, 4);
});

test('a threshold it had to guess is flagged', () => {
  const r = learn(['12', '85', '49', '51'], { 0: 'fail', 1: 'pass' });
  assert.ok(!r.results[2].sure && !r.results[3].sure);
});

test('problems are reported, not guessed around', () => {
  assert.equal(learn(['a', 'b'], {}).error, 'none');
  assert.equal(learn(['a', 'a'], { 0: 'x', 1: 'y' }).error, 'conflict');
  assert.equal(learn(['x'.repeat(5000), 'b'], { 0: 'x' }).error, 'long');
  assert.deepEqual(learn([], {}).results, []);
});

test('examples always come back exactly as given', () => {
  for (const t of JSON.parse(readFileSync(new URL('../bench/tasks-dev.json', import.meta.url), 'utf8')).slice(0, 30)) {
    const r = learn(t.rows, { 1: t.out[1], 4: t.out[4] });
    if (!r.error) { assert.equal(r.results[1].out, t.out[1]); assert.equal(r.results[4].out, t.out[4]); }
  }
});

test('a word that may depend on a number it does not use is flagged', () => {
  const r = learn([['s1', '18.5'], ['s2', '31.0'], ['s3', '18.5']], { 0: 's1 OK' });
  assert.deepEqual(r.results.map((x) => x.sure), [true, false, true]);
});

test('evidence is not overstated, and ordinary lists are not flooded with flags', () => {
  assert.deepEqual(learn(['paid', 'paid', 'unpaid', 'refunded'], { 0: 'OK', 1: 'OK' }).results.map((x) => x.sure), [true, true, false, false]);
  assert.deepEqual(learn(['5', '900', '', '7'], { 0: 'small', 1: 'big' }).results[2].sure, false);
  const names = ['Ada Love', 'Bea Kay', 'Cy Lane', 'Dee Ray', 'Eve Fox', 'Flo Dunn', 'Gus Hart'], flags = (rows, examples) => learn(rows, examples).unsure;
  const people = Array.from({ length: 200 }, (_, i) => [String(1000 + i * 7), ...names[i % 7].split(' '), String((i * 37) % 90)]);
  assert.ok(flags(people, { 0: 'Dear Ada Love' }) < 12);
  assert.ok(flags(people.map((r) => [r[0], r[1], r[2]]), { 0: 'Dear Ada Love' }) === 0);
});

test('numbers between two known limits are flagged', () => {
  const r = learn([['A', '24'], ['B', '0'], ['C', '10'], ['D', '90']], { 0: 'A in stock', 1: 'B sold out' });
  assert.deepEqual(r.results.map((x) => x.sure), [true, true, false, true]);
});

test('a case like none of the examples is flagged', () => {
  const r = learn(['Alice - yes', 'Bob - no', 'Cara - maybe', 'Dan - yes', 'Fay - no', 'Gus - maybe'], { 0: 'Alice: coming', 1: 'Bob: declined' });
  assert.deepEqual([2, 3, 5].map((i) => r.results[i].sure), [false, true, false]); // maybe, yes, maybe
});

test('a rare layout deep in a long list still raises a question', () => {
  const rows = Array.from({ length: 30000 }, (_, i) => `ABC-${100 + (i % 900)}`);
  rows[111] = rows[29999] = 'WXYZ-55';
  const r = learn(rows, { 0: 'ABC' });
  assert.deepEqual([r.results[111].sure, r.results[29999].sure, r.results[5].sure], [false, false, true]);
});

test('the program agrees with every example, repeated and blank ones too', () => {
  for (const [rows, examples] of [[['paid', 'open', 'paid'], { 0: '1', 2: '1' }], [['a', '', 'b', ''], { 0: 'A', 1: 'N/A' }], [['a', 'b', ''], { 0: 'X', 1: 'X', 2: '' }]]) {
    const r = learn(rows, examples);
    rows.forEach((row, i) => assert.equal(run(r.program, [row, String(i + 1)]) ?? '', r.results[i].out));
    for (const i in examples) assert.equal(r.results[i].out, examples[i]);
  }
});

test('digits a number cannot hold exactly are never made up', () => {
  assert.equal(learn(['1234567', '4111111111111111'], { 0: '1,234,567' }).results[1].out, null);
});

test('explanations say which date, which way, and small numbers in full', () => {
  const say = (rows, examples) => explain(learn(rows, examples).program).map((s) => [s.when, ...s.parts].join(' ')).join(' ');
  assert.match(say(['10:30', '11:45'], { 0: '10:00', 1: '11:15' }), /minus 30 minutes/);
  assert.match(say(['2024-01-05 to 2024-01-09', '2024-02-01 to 2024-02-03'], { 0: '4', 1: '2' }), /second date in the text minus the date/);
  assert.match(say(['0.0001', '0.9', '0.0004', '0.8'], { 0: 'low', 1: 'high', 2: 'high', 3: 'high' }), /0\.000[2-4]/);
});

test('a heading may be called anything', () => {
  const p = learn(['a.txt', 'b.md'], { 0: '1. a.txt' }).program;
  for (const code of [toPython(p, { columns: ['Row Number'] }), toJS(p, { columns: ['Row Number'] })]) assert.match(code, /\(row_number_, row_number\)/);
});

test('repetitive and long text finishes quickly', { timeout: 15000 }, () => {
  learn(['why' + '?'.repeat(1500) + 'ok', 'no?ok'], { 0: 'why' });
  learn(['ab cd', 'x' + ' '.repeat(50000) + 'y', '.'.repeat(200000) + 'x'], { 0: 'ab' });
  learn(['a-'.repeat(1900), 'b-c'], { 0: 'a_'.repeat(1900) });
});

test('very long rows finish quickly', { timeout: 20000 }, () => {
  learn(['A'.repeat(3900), 'B'.repeat(200000), ' '.repeat(100000) + 'x', 'a.b-'.repeat(50000)], { 0: 'AAA' });
});

test('CSV survives a round trip', () => {
  const rows = [['a', 'b "q"', 'c,d'], ['line\nbreak', '', 'é'], ['', '', '']];
  for (const sep of [',', '\t', ';']) assert.deepEqual(parseCSV(writeCSV(rows, sep), sep), rows);
  assert.equal(sniff('"a,b,c";x;y\n'), ';');
  assert.deepEqual(parseCSV('a\n1\n\n3\n'), [['a'], ['1'], [''], ['3']]);
  assert.throws(() => parseCSV('a,b\n1,"2\n3,4\n'), /never closed/);
  assert.deepEqual(parseCSV('\ufeffa,b\r\n1,2\r\n\r\n3,4'), [['a', 'b'], ['1', '2'], ['3', '4']]);
});

test('accuracy has not slipped', () => {
  const s = score(JSON.parse(readFileSync(new URL('../bench/tasks-dev.json', import.meta.url), 'utf8')));
  assert.ok(s.by1 >= 38 && s.by2 >= 56 && s.by3 >= 63, `solved ${s.by1}, ${s.by2}, ${s.by3} of 80 after 1, 2, 3 examples`);
});
