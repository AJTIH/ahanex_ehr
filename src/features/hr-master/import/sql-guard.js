// The legacy database (medi_hrm) is PRODUCTION. Every statement sent to it passes through this guard first:
// only one SELECT or SHOW statement, nothing that writes, locks or calls a routine.

const FORBIDDEN = /\b(insert|update|delete|drop|alter|create|truncate|call|grant|revoke|replace|rename|lock|unlock|handler|load|set)\b|\binto\s+(outfile|dumpfile)\b|\bfor\s+(update|share)\b/i;

function stripComments(sql) {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/--[^\n]*/g, " ")
    .replace(/#[^\n]*/g, " ");
}

export function assertSelectOnly(sql) {
  const text = stripComments(String(sql ?? "")).trim().replace(/;+\s*$/, "");
  if (!text) throw new Error("Refused: empty statement.");
  if (text.includes(";")) throw new Error("Refused: more than one statement.");
  if (!/^(select|show)\b/i.test(text)) throw new Error("Refused: only SELECT or SHOW is allowed on the legacy database.");
  // String literals are removed before the keyword check so a value such as 'update' does not trip it.
  const withoutStrings = text.replace(/'(?:[^'\\]|\\.)*'/g, "''").replace(/"(?:[^"\\]|\\.)*"/g, '""');
  if (FORBIDDEN.test(withoutStrings)) throw new Error("Refused: the statement contains a write, lock or call keyword.");
}
