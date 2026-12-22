import { explain, learn, toJS, toPython } from '../src/index.js';

self.onmessage = ({ data: { rows, examples, heads } }) => {
  const result = learn(rows, examples), single = heads.length === 1 && heads[0] === 'text';
  let code = null;
  if (result.program) {
    const opts = { columns: single ? ['text'] : heads, examples: Object.keys(examples).length };
    code = { steps: explain(result.program, opts), py: toPython(result.program, opts), js: toJS(result.program, opts), rule: JSON.stringify({ followsuit: 1, columns: opts.columns, program: result.program }) + '\n' };
  }
  delete result.programs;
  self.postMessage({ result, code });
};
