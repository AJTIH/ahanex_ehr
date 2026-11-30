// Builds database/seeds/data/kerala-localities.json from the India Post "All India Pincode Directory" (data.gov.in, Government Open Data
// License - India). Run once when the directory is refreshed; the JSON is committed, so `npm run db:seed` needs no network.
//
//   node scripts/address/build-kerala-localities.mjs <path to the directory CSV>
//
// The CSV needs the columns OfficeName, Pincode, District, StateName (the layout of the file published on data.gov.in). Only Kerala rows are used.
// The CSV is downloaded data: it is read as text and every value is checked before it is written, never executed.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

const input = process.argv[2];
if (!input) {
  console.error("Usage: node scripts/address/build-kerala-localities.mjs <pincode directory CSV>");
  process.exit(1);
}
const OUT = new URL("../../database/seeds/data/kerala-localities.json", import.meta.url);

// A small CSV reader: quoted fields, doubled quotes, commas and line breaks inside quotes.
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i += 1; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(field); field = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      row.push(field); field = "";
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = [];
    } else field += ch;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  return rows;
}

const SMALL = new Set(["of", "and", "the", "in", "at"]);
// The office type at the end ("B.O", "S.O"), or in the middle followed by the place it reports to ("ALA S.O ALAPPUZHA", "AGALI S.O (PALAKKAD)").
const SUFFIX = /\s+(?:B\.?\s?O|S\.?\s?O|H\.?\s?O|P\.?\s?O)\.?(?:\s.*)?$/i;

// "KAKKANAD WEST B.O" -> "Kakkanad West"; "NODAL DELIVERY CENTER, THRISSUR" -> "Nodal Delivery Center, Thrissur".
function tidyName(raw) {
  let name = raw.replace(/\s+/g, " ").trim().replace(SUFFIX, "").trim();
  name = name.toLowerCase().replace(/(^|[\s\-(/.,])([a-z])/g, (m, sep, ch) => sep + ch.toUpperCase());
  name = name.replace(/\b(Of|And|The|In|At)\b/g, (w, _w, offset) => (offset > 0 && SMALL.has(w.toLowerCase()) ? w.toLowerCase() : w));
  return name.slice(0, 150);
}
const tidyDistrict = (raw) => raw.trim().toLowerCase().replace(/(^|[\s\-])([a-z])/g, (m, sep, ch) => sep + ch.toUpperCase());

const rows = parseCsv(readFileSync(input, "utf8"));
const header = rows.shift().map((h) => h.trim());
const col = Object.fromEntries(["OfficeName", "Pincode", "District", "StateName"].map((n) => [n, header.indexOf(n)]));
for (const [n, i] of Object.entries(col)) if (i < 0) throw new Error(`Column ${n} not found in the CSV header.`);

const byDistrict = new Map();
for (const r of rows) {
  if (r[col.StateName].trim().toUpperCase() !== "KERALA") continue;
  const pincode = r[col.Pincode].trim();
  const name = tidyName(r[col.OfficeName]);
  const district = tidyDistrict(r[col.District]);
  if (!/^[1-9]\d{5}$/.test(pincode) || !name || !district) continue; // anything odd is left out, not guessed
  if (!byDistrict.has(district)) byDistrict.set(district, []);
  byDistrict.get(district).push({ name, pincode });
}

const result = {};
let total = 0;
for (const district of [...byDistrict.keys()].sort()) {
  // The same name more than once in a district: one row when the pincode is the same, otherwise each gets its pincode in brackets.
  const groups = new Map();
  for (const loc of byDistrict.get(district)) {
    const key = loc.name.toLowerCase();
    if (!groups.has(key)) groups.set(key, new Map());
    groups.get(key).set(loc.pincode, loc.name);
  }
  const list = [];
  for (const pins of groups.values()) {
    for (const [pincode, name] of pins) list.push([pins.size > 1 ? `${name} (${pincode})` : name, pincode]);
  }
  list.sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));
  result[district] = list;
  total += list.length;
}

mkdirSync(dirname(OUT.pathname.replace(/^\/([A-Za-z]:)/, "$1")), { recursive: true });
writeFileSync(OUT, `${JSON.stringify(result)}\n`);
console.log(`${Object.keys(result).length} districts, ${total} localities written.`);
