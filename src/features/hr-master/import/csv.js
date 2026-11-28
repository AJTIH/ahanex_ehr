// Small CSV reader/writer for the review and load-report files (no package; RFC 4180 quoting, UTF-8 with a BOM so Excel
// shows Malayalam correctly).

const BOM = "﻿";

function cell(value) {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(rows, columns) {
  const lines = [columns.map(cell).join(",")];
  for (const row of rows) lines.push(columns.map((column) => cell(row[column])).join(","));
  return `${BOM}${lines.join("\r\n")}\r\n`;
}

// The review files are written with commas, but a spreadsheet may save them back tab-separated: the delimiter is read from the header line.
function sniffDelimiter(source) {
  const header = source.split(/\r?\n/, 1)[0] ?? "";
  const tabs = (header.match(/\t/g) ?? []).length;
  const commas = (header.match(/,/g) ?? []).length;
  return tabs > commas ? "\t" : ",";
}

export function parseCsv(text) {
  const source = String(text ?? "").replace(/^﻿/, "");
  const delimiter = sniffDelimiter(source);
  const records = [];
  let record = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (quoted) {
      if (char === '"' && source[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"') quoted = true;
    else if (char === delimiter) {
      record.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && source[i + 1] === "\n") i += 1;
      record.push(field);
      field = "";
      if (record.some((value) => value !== "")) records.push(record);
      record = [];
    } else field += char;
  }
  record.push(field);
  if (record.some((value) => value !== "")) records.push(record);
  if (!records.length) return [];
  const [header, ...body] = records;
  return body.map((values) => Object.fromEntries(header.map((name, index) => [name, values[index] ?? ""])));
}
