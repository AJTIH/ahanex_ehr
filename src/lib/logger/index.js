// Minimal leveled logger. Redacts anything that looks like a secret before writing.
const LEVELS = { DEBUG: 10, INFO: 20, WARN: 30, ERROR: 40 };
const SENSITIVE = /pass(word)?|token|secret|authorization|cookie|hash|smtp_pass/i;

function minLevel() {
  const configured = (process.env.LOG_LEVEL || "").toUpperCase();
  if (LEVELS[configured]) return LEVELS[configured];
  return process.env.NODE_ENV === "production" ? LEVELS.INFO : LEVELS.DEBUG;
}

function redact(value, depth = 0) {
  if (value == null || depth > 4) return value;
  if (value instanceof Error) {
    // Never include SQL text/params from driver errors beyond code + a safe message.
    return { name: value.name, code: value.code, message: value.sqlMessage ? "[db error]" : value.message };
  }
  if (Array.isArray(value)) return value.map((item) => redact(item, depth + 1));
  if (typeof value === "object") {
    const out = {};
    for (const [key, val] of Object.entries(value)) {
      out[key] = SENSITIVE.test(key) ? "[REDACTED]" : redact(val, depth + 1);
    }
    return out;
  }
  return value;
}

function write(level, message, meta) {
  if (LEVELS[level] < minLevel()) return;
  const line = { time: new Date().toISOString(), level, message, ...(meta ? { meta: redact(meta) } : {}) };
  const out = level === "ERROR" ? console.error : level === "WARN" ? console.warn : console.log;
  out(JSON.stringify(line));
}

export const logger = {
  debug: (message, meta) => write("DEBUG", message, meta),
  info: (message, meta) => write("INFO", message, meta),
  warn: (message, meta) => write("WARN", message, meta),
  error: (message, meta) => write("ERROR", message, meta),
};
