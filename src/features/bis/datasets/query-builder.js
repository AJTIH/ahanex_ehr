// Builds the READ-ONLY Oracle SELECT for a dataset from its definition (table, columns, watermark column).
// Plain module (no "@/" alias) — shared by the web app and worker/. Identifiers come from the dataset
// definition files in this folder (developer-reviewed, never from user input) and are still validated
// here; every value (date window) travels as a bind variable. The result is additionally checked by the
// SELECT-only guard in src/lib/bis/oracle-sql-guard.js before it reaches Oracle.

const IDENT = /^[A-Za-z][A-Za-z0-9_$#]*$/;
const QUALIFIED_IDENT = /^[A-Za-z][A-Za-z0-9_$#]*(\.[A-Za-z][A-Za-z0-9_$#]*)?$/;

export const COLUMN_TYPES = ["string", "integer", "decimal", "date", "datetime"];

export function isIdentifier(value) {
  return typeof value === "string" && IDENT.test(value);
}

export function isQualifiedIdentifier(value) {
  return typeof value === "string" && QUALIFIED_IDENT.test(value);
}

// Dates and decimals are converted to text IN ORACLE so no timezone shift or float rounding can happen on
// the way (money is DECIMAL, never a float); MySQL parses the text back into DATE/DATETIME/DECIMAL.
function selectExpression(column) {
  const name = column.source;
  switch (column.type) {
    case "datetime":
      return `TO_CHAR(${name}, 'YYYY-MM-DD HH24:MI:SS') AS ${name}`;
    case "date":
      return `TO_CHAR(${name}, 'YYYY-MM-DD') AS ${name}`;
    case "decimal":
      return `TO_CHAR(${name}, 'TM9') AS ${name}`;
    default:
      return name;
  }
}

// Returns { sql, usesWindow }. Incremental datasets filter on [from_ts, to_ts) of the watermark column.
export function buildSelect(dataset) {
  if (dataset.source.sql) {
    return { sql: dataset.source.sql, usesWindow: dataset.mode === "incremental" };
  }

  const { table, watermarkColumn, orderBy } = dataset.source;
  const select = dataset.columns.map(selectExpression).join(", ");
  let sql = `SELECT ${select} FROM ${table}`;

  if (dataset.mode === "incremental") {
    sql +=
      ` WHERE ${watermarkColumn} >= TO_DATE(:from_ts, 'YYYY-MM-DD HH24:MI:SS')` +
      ` AND ${watermarkColumn} < TO_DATE(:to_ts, 'YYYY-MM-DD HH24:MI:SS')`;
  }
  if (orderBy?.length) sql += ` ORDER BY ${orderBy.join(", ")}`;
  return { sql, usesWindow: dataset.mode === "incremental" };
}

// Oracle value -> value stored in MySQL, by the column's declared type.
export function toMysqlValue(type, value) {
  if (value === null || value === undefined || value === "") return null;
  switch (type) {
    case "integer":
      return Number(value);
    case "decimal":
    case "date":
    case "datetime":
    case "string":
    default:
      return String(value);
  }
}
