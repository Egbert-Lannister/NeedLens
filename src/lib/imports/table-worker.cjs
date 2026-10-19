/* eslint-disable @typescript-eslint/no-require-imports -- Disposable Node CommonJS parser: SheetJS's CJS build automatically loads legacy XLS codepages. */
// Isolated, disposable parser process. CommonJS SheetJS loads legacy codepages.
const XLSX = require('xlsx');
const Papa = require('papaparse');
const { inflateRawSync } = require('node:zlib');
const MAX_ROWS = 10000, MAX_COLUMNS = 200, MAX_CELL = 64000, MAX_OUTPUT = 8 * 1024 * 1024;

function validateZip(buffer) {
  let end = -1;
  for (let p = buffer.length - 22; p >= Math.max(0, buffer.length - 65557); p--) {
    if (buffer.readUInt32LE(p) === 0x06054b50) { end = p; break; }
  }
  if (end < 0) throw new Error('Invalid XLSX ZIP directory');
  const count = buffer.readUInt16LE(end + 10);
  if (count > 2000 || count === 0xffff) throw new Error('Workbook archive is too complex');
  let p = buffer.readUInt32LE(end + 16), total = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > buffer.length || buffer.readUInt32LE(p) !== 0x02014b50) throw new Error('Invalid workbook archive');
    const compressed = buffer.readUInt32LE(p + 20), expanded = buffer.readUInt32LE(p + 24);
    total += expanded;
    if (expanded > 32 * 1024 * 1024 || total > 64 * 1024 * 1024 || expanded > Math.max(compressed, 1) * 1000) throw new Error('Workbook decompression limit exceeded');
    const local = buffer.readUInt32LE(p + 42);
    if (local + 30 > buffer.length || buffer.readUInt32LE(local) !== 0x04034b50) throw new Error('Invalid ZIP entry');
    const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
    if (start + compressed > buffer.length) throw new Error('Truncated ZIP entry');
    const method = buffer.readUInt16LE(p + 10);
    if (![0, 8].includes(method)) throw new Error('Unsupported ZIP compression');
    const actual = method === 8 ? inflateRawSync(buffer.subarray(start, start + compressed), { maxOutputLength: 32 * 1024 * 1024 }).length : compressed;
    if (actual !== expanded) throw new Error('Invalid decompressed entry size');
    p += 46 + buffer.readUInt16LE(p + 28) + buffer.readUInt16LE(p + 30) + buffer.readUInt16LE(p + 32);
  }
}

function decodeCsv(buffer) {
  if (buffer[0] === 0xff && buffer[1] === 0xfe) return new TextDecoder('utf-16le').decode(buffer);
  if (buffer[0] === 0xfe && buffer[1] === 0xff) return new TextDecoder('utf-16be').decode(buffer);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buffer); }
  catch { return new TextDecoder('gb18030', { fatal: true }).decode(buffer); }
}

process.once('message', ({ name, data }) => {
  try {
    const buffer = Buffer.from(data, 'base64');
    if (buffer.length > 10 * 1024 * 1024) throw new Error('File exceeds 10 MB');
    let rows, headers;
    if (name.endsWith('.csv')) {
      const parsed = Papa.parse(decodeCsv(buffer), { header: true, skipEmptyLines: true, preview: MAX_ROWS + 1 });
      if (parsed.errors.some(e => e.code !== 'UndetectableDelimiter')) throw new Error('Malformed CSV; check delimiters, quotes and column counts');
      rows = parsed.data;
      headers = parsed.meta.fields || Object.keys(rows[0] || {});
    } else {
      if (name.endsWith('.xlsx')) validateZip(buffer);
      else if (!(buffer[0] === 0xd0 && buffer[1] === 0xcf) && !(buffer[0] === 0x09 && [0, 2, 4, 8].includes(buffer[1]))) throw new Error('Invalid XLS signature');
      const wb = XLSX.read(buffer, { type: 'buffer', sheetRows: MAX_ROWS + 2, sheets: 0, cellFormula: false, cellHTML: false, cellStyles: false, bookVBA: false });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      if (!sheet) throw new Error('Workbook has no worksheet');
      const range = XLSX.utils.decode_range(sheet['!fullref'] || sheet['!ref'] || 'A1');
      if (range.e.r > MAX_ROWS || range.e.c >= MAX_COLUMNS) throw new Error('Worksheet exceeds 10000 rows or 200 columns');
      rows = XLSX.utils.sheet_to_json(sheet, { defval: '' });
      headers = Object.keys(rows[0] || {});
    }
    if (rows.length > MAX_ROWS || headers.length > MAX_COLUMNS) throw new Error('Import exceeds 10000 rows or 200 columns');
    if (headers.some(h => ['__proto__', 'constructor', 'prototype'].includes(h))) throw new Error('Unsafe column name');
    for (const row of rows) for (const value of Object.values(row)) if (String(value).length > MAX_CELL) throw new Error('A cell exceeds 64000 characters');
    const result = { headers, rows };
    if (JSON.stringify(result).length > MAX_OUTPUT) throw new Error('Parsed data exceeds 8 MB');
    process.send({ result }, () => process.exit(0));
  } catch (error) {
    process.send({ error: error instanceof Error ? error.message : 'Could not parse table' }, () => process.exit(0));
  }
});
