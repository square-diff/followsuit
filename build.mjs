// Packs the app into one file, docs/index.html, which works offline and from a plain file.
// Each module becomes a function that returns its exports, so function text stays readable for the JavaScript export.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

function bundle(entry) {
  const ids = new Map(), out = [];
  const add = (file) => {
    if (ids.has(file)) return ids.get(file);
    const id = `m${ids.size}`, names = [];
    ids.set(file, id);
    const from = (spec) => add(resolve(dirname(file), spec));
    const code = readFileSync(file, 'utf8')
      .replace(/^import \* as (\w+) from '(.+)';$/gm, (_, n, s) => `const ${n} = ${from(s)};`)
      .replace(/^import \{([^}]+)\} from '(.+)';$/gm, (_, list, s) => `const {${list.replace(/ as /g, ': ')}} = ${from(s)};`)
      .replace(/^export \{([^}]+)\} from '(.+)';$/gm, (_, list, s) => { const m = from(s); list.split(',').forEach((n) => names.push(`${n.trim()}: ${m}.${n.trim()}`)); return ''; })
      .replace(/^export (async function|function|const|class) (\w+)/gm, (_, kind, n) => { names.push(n); return `${kind} ${n}`; });
    if (/^(import|export) /m.test(code)) throw new Error(`Unsupported import or export in ${file}`);
    out.push(`const ${id} = (() => {\n${code}\nreturn { ${names.join(', ')} };\n})();`);
    return id;
  };
  add(resolve(entry));
  return out.join('\n').replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');
}

const html = readFileSync('web/index.html', 'utf8').replace('/*ENGINE*/', () => bundle('web/worker.js')).replace('/*APP*/', () => bundle('web/app.js'));
mkdirSync('docs', { recursive: true });
writeFileSync('docs/index.html', html);
console.log(`docs/index.html, ${Math.round(html.length / 1024)} KB`);
