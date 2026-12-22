/** Split CSV or TSV text into rows. Quoted cells may hold separators, line breaks and "" for a quote. Blank lines are skipped, unless there is only one column. */
export function parseCSV(text, sep = sniff(text)) {
  const rows = [];
  let row = [], cell = '', quoted = false, i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const endRow = () => { row.push(cell); cell = ''; if (row.length > 1 || row[0] !== '' || rows[0]?.length === 1) rows.push(row); row = []; };
  for (; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === sep) { row.push(cell); cell = ''; } else if (c === '\n') endRow();
    else if (c !== '\r' || text[i + 1] !== '\n') cell += c;
  }
  if (quoted) throw new Error(`Row ${rows.length} has a quote that is never closed.`);
  if (cell !== '' || row.length) endRow();
  return rows;
}

/** The separator the first line uses most, ignoring quoted text. */
export function sniff(text) {
  const line = text.replace(/"(?:[^"]|"")*"/g, '').split('\n', 1)[0];
  return [',', '\t', ';', '|'].map((s) => [s, line.split(s).length]).sort((a, b) => b[1] - a[1])[0][0];
}

export function writeCSV(rows, sep = ',', eol = '\n') {
  const cell = (s) => (s.includes(sep) || /["\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  return rows.map((r) => r.map(cell).join(sep) + eol).join('');
}
