// Drives the packed page in a real, headless Chrome over its debugging protocol.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, openSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const chromePath = [process.env.CHROME, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => p && existsSync(p));
const dir = mkdtempSync(join(tmpdir(), 'followsuit-web-')), page = pathToFileURL(resolve('docs/index.html')).href;
let chrome, ws, id = 0;
const waiting = new Map(), errors = [], requests = [];
const send = (method, params = {}) => new Promise((done, fail) => { waiting.set(++id, { done, fail }); ws.send(JSON.stringify({ id, method, params })); });
const js = async (code) => {
  const r = await send('Runtime.evaluate', { expression: `(async () => { ${code} })()`, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
};
const until = async (code) => { for (let i = 0; i < 500; i++) { if (await js(`return ${code}`)) return; await new Promise((r) => setTimeout(r, 40)); } assert.fail(`Never became true: ${code}\n${await js('return document.body.innerText.slice(0, 1500)')}`); };
const type = (text) => send('Input.insertText', { text });
const key = async (name, code) => { for (const t of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type: t, key: name, code: name, windowsVirtualKeyCode: code, ...(name === 'Enter' && t === 'keyDown' ? { text: '\r' } : {}) }); };
const values = () => js(`return [...document.querySelectorAll('#tbody input')].map((i) => i.value)`);
const click = (sel) => js(`document.querySelector(${JSON.stringify(sel)}).click()`);
const sample = async (name) => { await open(); await js(`[...document.querySelectorAll('#samples button')].find((b) => b.textContent === ${JSON.stringify(name)}).click()`); await until(`!document.getElementById('take').hidden`); };
const open = async () => { await send('Page.navigate', { url: page }); await until(`document.readyState === 'complete' && document.querySelectorAll('#samples button').length > 0`); };
const paste = async (text) => { await open(); await js(`document.getElementById('text').value = ${JSON.stringify(text)}; document.querySelector('#paste .main').click()`); };
export const shot = async (file) => { const { data } = await send('Page.captureScreenshot'); writeFileSync(file, Buffer.from(data, 'base64')); };

const opts = { skip: chromePath ? false : 'Chrome is not installed' };
before(async () => {
  if (!chromePath) return;
  const log = join(dir, 'chrome.log');
  chrome = spawn(chromePath, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${dir}`, '--no-first-run', '--disable-gpu', '--window-size=1360,860', ...(process.env.CI ? ['--no-sandbox'] : []), 'about:blank'], { stdio: ['ignore', 'ignore', openSync(log, 'w')] });
  const portFile = join(dir, 'DevToolsActivePort');
  // The first start on a fresh, busy machine can take well over ten seconds.
  for (const end = Date.now() + 90000; !(existsSync(portFile) && readFileSync(portFile, 'utf8').includes('\n'));) {
    if (chrome.exitCode !== null || chrome.signalCode || Date.now() > end) throw new Error(`Chrome did not start (exit ${chrome.exitCode ?? chrome.signalCode}):\n${readFileSync(log, 'utf8').slice(-3000)}`);
    await new Promise((r) => setTimeout(r, 50));
  }
  const port = readFileSync(portFile, 'utf8').split('\n')[0];
  const target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page');
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => { ws.onopen = r; });
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) { const w = waiting.get(m.id); waiting.delete(m.id); m.error ? w.fail(new Error(m.error.message)) : w.done(m.result); }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') errors.push(m.params.entry.text);
    if (m.method === 'Network.requestWillBeSent') requests.push(m.params.request.url);
  };
  for (const d of ['Page', 'Runtime', 'Log', 'Network']) await send(`${d}.enable`);
  await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dir });
});
after(() => { ws?.close(); chrome?.kill(); });

test('every sample fills in every row', opts, async () => {
  await open();
  const names = await js(`return [...document.querySelectorAll('#samples button')].map((b) => b.textContent)`);
  for (const n of names) {
    await sample(n);
    assert.ok((await values()).every((v) => v), `${n}: ${JSON.stringify(await values())}`);
    if (process.env.SHOTS) await shot(join(process.env.SHOTS, `${n.replace(/ /g, '-')}.png`));
  }
});

test('typing an answer, being asked, and answering', opts, async () => {
  await paste('Ann Smith\nBob Jones\nCy B. Lee\nDee Ray');
  await type('Smith, A.');
  await until(`!document.getElementById('ask').hidden`);
  assert.equal((await values())[1], 'Jones, B.');
  assert.match(await js(`return document.getElementById('askTitle').textContent`), /^Row 3/);
  await js(`[...document.querySelectorAll('#choices button')].find((b) => b.textContent === 'Lee, C.').click()`);
  await until(`document.getElementById('status').textContent === 'Every row looks certain'`);
  assert.deepEqual(await values(), ['Smith, A.', 'Jones, B.', 'Lee, C.', 'Ray, D.']);
  assert.equal(await js(`return document.querySelectorAll('tr.given').length`), 2);
  await click('tr.given:nth-child(3) button');
  await until(`document.querySelectorAll('tr.given').length === 1 && !document.getElementById('ask').hidden`);
});

test('keyboard: Enter keeps a suggestion and moves down, Enter on an empty box means blank', opts, async () => {
  await paste('ERROR disk full\nINFO started\nERROR net down\nINFO stopped');
  await type('disk full');
  await until(`document.querySelectorAll('#tbody input')[2].value === 'net down'`);
  await key('Enter', 13);
  assert.equal(await js(`return document.activeElement.dataset.row`), '1');
  await js(`document.activeElement.select()`);
  await key('Backspace', 8);
  await key('Enter', 13);
  await until(`document.querySelectorAll('#tbody input')[3].value === ''`);
  assert.deepEqual(await values(), ['disk full', '', 'net down', '']);
});

test('clearing a box does not refill it while typing', opts, async () => {
  await paste('Ann Smith\nBob Jones\nCy Lee');
  await type('Ann');
  await until(`document.querySelectorAll('#tbody input')[1].value === 'Bob'`);
  await js(`const i = document.querySelectorAll('#tbody input')[1]; i.focus(); i.select()`);
  await key('Backspace', 8);
  await new Promise((r) => setTimeout(r, 500));
  assert.equal((await values())[1], '');
  await type('Jones');
  await until(`document.querySelectorAll('tr.given').length === 2`);
  assert.equal((await values())[1], 'Jones');
});

test('spreadsheet cells, headings, download and a second column', opts, async () => {
  await sample('Order lines');
  assert.deepEqual((await values()).slice(1), ['10 × Notebook = $42.50', '2 × Desk lamp = $78.00', '144 × Pen = $50.40']);
  await click('#save');
  for (let i = 0; i < 100 && !existsSync(join(dir, 'results.csv')); i++) await new Promise((r) => setTimeout(r, 30));
  assert.match(readFileSync(join(dir, 'results.csv'), 'utf8'), /^item,qty,price,result\nMug,3,8\.50,3 × Mug = \$25\.50\n/);
  assert.match(await js(`return document.getElementById('code').textContent`), /def transform\(item, qty, price\):/);
  await click('#again');
  await type('MUG');
  await until(`document.querySelectorAll('#tbody input')[1].value === 'NOTEBOOK'`);
  assert.equal(await js(`return document.querySelectorAll('#thead th').length`), 6);
});

test('impossible examples are explained', opts, async () => {
  await paste('same\nsame\nother');
  await type('one');
  await until(`!document.getElementById('take').hidden`);
  await key('Enter', 13);
  await js(`document.activeElement.select()`);
  await type('two');
  await until(`document.getElementById('status').className === 'bad'`);
  assert.match(await js(`return document.getElementById('status').textContent`), /Rows 1 and 2 are the same/);
});

test('a mouse click on a choice works while a box is being edited, and the keyboard stays in the question', opts, async () => {
  await paste('Ann Smith\nBob Jones\nCy B. Lee\nDee Ray');
  await type('Smith, A.');
  await until(`!document.getElementById('ask').hidden`);
  const [x, y] = await js(`const b = [...document.querySelectorAll('#choices button')].find((b) => b.textContent === 'Lee, C.').getBoundingClientRect(); return [b.x + 9, b.y + 9]`);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await new Promise((r) => setTimeout(r, 90));
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  await until(`document.querySelectorAll('tr.given').length === 2`);
  await until(`document.activeElement.id === 'copy'`);
});

test('quick typing and quick Enter save what was typed, never an old suggestion', opts, async () => {
  await paste(Array.from({ length: 60 }, (_, i) => `2025-01-0${i % 9 + 1} 12:44:${10 + i % 50} INFO user=u${i} path=/p${i} took ${i * 7}ms`).join('\n'));
  await type('u0');
  await key('Enter', 13);
  await key('Enter', 13); // the engine has not answered yet
  await until(`!document.getElementById('take').hidden`);
  assert.equal(await js(`return document.querySelectorAll('tr.given').length`), 1);
  await js(`document.querySelector('[data-row="4"]').focus()`);
  await js(`document.activeElement.select()`);
  await type('x4');
  await key('ArrowDown', 40);
  await type('x5');
  await until(`document.querySelectorAll('tr.given').length === 3`);
  assert.deepEqual((await values()).slice(4, 6), ['x4', 'x5']);
});

test('only rows to check: a row stays while it is being answered', opts, async () => {
  await paste('Ann Smith\nBob Jones\nCy B. Lee\nDee Ray');
  await type('Smith, A.');
  await until(`!document.getElementById('ask').hidden`);
  await click('#only');
  await until(`document.querySelectorAll('#tbody tr').length === 1`);
  await js(`document.querySelector('[data-row="2"]').select()`);
  for (const c of 'Lee, C.') { await type(c); await new Promise((r) => setTimeout(r, 230)); }
  await until(`document.getElementById('status').textContent === 'Every row looks certain'`);
  assert.deepEqual(await values(), ['Lee, C.']);
});

test('half an answer stays with the row it was typed for', opts, async () => {
  await paste('Ann Smith\nBob Jones\nCy B. Lee\nDee Ray');
  await type('Smith, A.');
  await until(`!document.getElementById('ask').hidden`);
  await js(`document.getElementById('answer').focus()`);
  await type('Lee, C');
  await js(`const i = document.querySelector('[data-row="1"]'); i.focus(); i.select()`);
  await type('Jones, Bob');
  await until(`document.querySelectorAll('tr.given').length === 2`);
  await new Promise((r) => setTimeout(r, 300));
  assert.match(await js(`return document.getElementById('askTitle').textContent`), /^Row 3/);
  await js(`document.getElementById('answer').focus()`);
  await key('Enter', 13);
  await until(`document.querySelector('[data-row="2"]').value === 'Lee, C'`);
});

const drop = (name, bytes) => js(`const d = new DataTransfer(); d.items.add(new File([new Uint8Array(${JSON.stringify([...bytes])})], ${JSON.stringify(name)})); document.body.dispatchEvent(new DragEvent('drop', { dataTransfer: d, bubbles: true, cancelable: true }))`);
test('files: old Windows text, line breaks in cells, a wrong file, headings, and going back', opts, async () => {
  await open();
  await drop('shops.csv', Buffer.from('shop,town\n"Caf\xe9\nUno",Paris\nBar Due,Rome\n', 'latin1'));
  await until(`document.querySelectorAll('#tbody tr').length === 2`);
  assert.equal(await js(`return document.querySelector('td.src').textContent`), 'Café\nUno');
  await js(`document.querySelector('[data-row="1"]').focus()`);
  await type('Bar Due!');
  await until(`document.querySelector('[data-row="0"]').value === 'Café↵Uno!'`);
  await js(`document.querySelector('[data-row="0"]').focus()`);
  await key('Enter', 13);
  await until(`document.querySelectorAll('tr.given').length === 2`);
  await click('#save');
  for (let i = 0; i < 100 && !existsSync(join(dir, 'shops-results.csv')); i++) await new Promise((r) => setTimeout(r, 30));
  assert.match(readFileSync(join(dir, 'shops-results.csv'), 'utf8'), /Paris,"Café\nUno!"\n/);

  await drop('book.xlsx', [80, 75, 3, 4, 0, 0, 0, 255]);
  await until(`document.getElementById('status').textContent.startsWith('That is not a text file')`);
  assert.equal(await js(`return document.querySelectorAll('tr.given').length`), 2);
  await click('#heads');
  await until(`document.querySelectorAll('#tbody tr').length === 3 && document.querySelectorAll('tr.given').length === 2`);
  assert.equal(await js(`return document.querySelector('[data-row="2"]').value`), 'Bar Due!');
  await click('#back');
  await click('#paste .main');
  assert.equal(await js(`return document.querySelectorAll('#thead th').length`), 4);
});

test('more edges: an empty answer, a held question let go, focus after the last answer', opts, async () => {
  await paste('Ann Smith\nBob Jones\nCy B. Lee\nDee Ray\nEve Q. Fox');
  await type('Smith, A.');
  await until(`!document.getElementById('ask').hidden`);
  const row = await js(`return Number(document.getElementById('askTitle').textContent.match(/[0-9]+/)[0]) - 1`), other = row === 2 ? 4 : 2;
  await js(`document.getElementById('answer').focus()`);
  await key('Enter', 13); // empty: does nothing
  assert.equal(await js(`return document.querySelectorAll('tr.given').length`), 1);
  await type('F');
  await js(`const i = document.querySelector('[data-row="${other}"]'); i.focus(); i.select()`);
  await type(other === 2 ? 'Lee, C.' : 'Fox, E.');
  await until(`document.getElementById('status').textContent === 'Every row looks certain'`);
  assert.equal(await js(`return document.getElementById('ask').hidden`), false);
  await js(`document.getElementById('answer').focus()`);
  await key('Backspace', 8);
  await js(`document.querySelector('[data-row="0"]').focus()`);
  await until(`document.getElementById('ask').hidden`);

  await paste('Ann Smith\nBob Jones\nCy B. Lee\nDee Ray');
  await type('Smith, A.');
  await until(`!document.getElementById('ask').hidden`);
  await js(`document.getElementById('answer').focus()`);
  await type('Lee, C.');
  await key('Enter', 13);
  await until(`document.getElementById('ask').hidden && document.activeElement.id === 'copy'`);
});

test('more edges: commas in copied cells, a real ↵, files without rows', opts, async () => {
  await paste('Smith, Ann\t3\nJones, Bob\t4');
  assert.equal(await js(`return document.querySelector('td.src').textContent`), 'Smith, Ann');
  await paste('Press ↵ now\nHold ↵ then');
  await type('Press ↵');
  await until(`document.querySelector('[data-row="1"]').value === 'Hold ↵'`);
  await js(`document.querySelector('[data-row="0"]').select()`);
  await type('X↵ Press');
  await until(`document.getElementById('steps').textContent.includes('X↵')`);
  await open();
  for (const [name, text] of [['a.csv', '""'], ['b.csv', 'x,y\n']]) {
    await drop(name, Buffer.from(text));
    await until(`document.getElementById('problem').textContent.startsWith('That file has no rows')`);
    assert.equal(await js(`return document.getElementById('work').hidden`), true);
    await js(`document.getElementById('problem').textContent = ''`);
  }
});

test('filtering a big list does not cut off typing', opts, async () => {
  await paste(Array.from({ length: 20000 }, (_, i) => `ann${i} smith-${i}`).join('\n'));
  await type('SMITH-0');
  await until(`!document.getElementById('take').hidden`);
  await js(`const i = document.querySelector('[data-row="1"]'); i.focus(); i.select()`);
  await type('X');
  await click('#only');
  await js(`const i = document.querySelector('[data-row="3"]'); i.focus(); i.select()`);
  for (const c of 'HELLO') { await type(c); await new Promise((r) => setTimeout(r, 60)); }
  await until(`document.querySelectorAll('tr.given').length === 3`);
  assert.equal(await js(`return document.querySelector('[data-row="3"]').value`), 'HELLO');
});

test('a download right after typing has the new results', opts, async () => {
  await paste('Ann Smith\nBob Jones');
  await type('Ann');
  await until(`!document.getElementById('take').hidden`);
  await js(`document.activeElement.select()`);
  await type('Smith');
  await click('#save');
  for (let i = 0; i < 100 && !existsSync(join(dir, 'results.txt')); i++) await new Promise((r) => setTimeout(r, 30));
  assert.equal(readFileSync(join(dir, 'results.txt'), 'utf8'), 'Smith\nJones\n');
});

test('markup in the data is shown as text, and big lists stay usable', opts, async () => {
  await paste('<img src=x onerror=alert(1)>\n' + Array.from({ length: 20000 }, (_, i) => `<b>${i}</b> item ${i}`).join('\n'));
  await type('<img src=x onerror=alert(1)>!');
  await until(`document.querySelectorAll('#tbody input')[5].value.endsWith('!')`);
  assert.equal(await js(`return document.querySelectorAll('main img, td b').length`), 0);
  assert.equal(await js(`return document.querySelectorAll('#tbody tr').length`), 200);
  await click('#moreBtn');
  assert.equal(await js(`return document.querySelectorAll('#tbody tr').length`), 1200);
});

test('fits a phone', opts, async () => {
  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 760, deviceScaleFactor: 2, mobile: true });
  await sample('Names');
  assert.ok(await js('return document.documentElement.scrollWidth <= innerWidth'));
  assert.ok(await js(`return document.getElementById('ask').getBoundingClientRect().top > document.getElementById('sheet').getBoundingClientRect().bottom`), 'the question must not push the table down');
  if (process.env.SHOTS) await shot(join(process.env.SHOTS, 'phone.png'));
  await open();
  assert.ok(await js('return document.documentElement.scrollWidth <= innerWidth'));
  await send('Emulation.clearDeviceMetricsOverride');
  if (process.env.SHOTS) {
    await open(); await shot(join(process.env.SHOTS, 'start.png'));
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
    await sample('Log lines'); await shot(join(process.env.SHOTS, 'dark.png'));
  }
});

test('nothing went wrong and nothing left the page', opts, () => {
  assert.deepEqual(errors, []);
  assert.deepEqual(requests.filter((u) => !/^(file|blob|data):/.test(u)), []);
});
