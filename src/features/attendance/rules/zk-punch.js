// Pure rules for turning a row of the ZK software's iclock_transaction into a Ahanex punch. No I/O, no clock except the `nowMs` argument.
// The ZK punch_time is the device's LOCAL time (India, UTC+05:30, no daylight saving); Ahanex keeps UTC.
import { BAD_TIME_AHEAD_MS, BAD_TIME_BEFORE, MATCH_STATUS, ZK_LOCAL_OFFSET_MINUTES } from "@/features/attendance/constants/attendance-constants";

const OFFSET_MS = ZK_LOCAL_OFFSET_MINUTES * 60_000;
const TEXT = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?$/;

const pad = (n, width = 2) => String(n).padStart(width, "0");

// "2026-11-25 13:50:27.000000" (local) -> "2026-11-25 08:20:27.000" (UTC). Milliseconds are kept, microseconds cut.
export function zkLocalToUtc(text) {
  const match = TEXT.exec(String(text).trim());
  if (!match) throw new Error("zkLocalToUtc: not a MySQL date and time");
  const [, y, mo, d, h, mi, s, fraction = "0"] = match;
  const ms = Number(fraction.padEnd(3, "0").slice(0, 3));
  const utc = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s), ms) - OFFSET_MS);
  return `${utc.getUTCFullYear()}-${pad(utc.getUTCMonth() + 1)}-${pad(utc.getUTCDate())} ${pad(utc.getUTCHours())}:${pad(utc.getUTCMinutes())}:${pad(utc.getUTCSeconds())}.${pad(utc.getUTCMilliseconds(), 3)}`;
}

const utcMs = (utcText) => {
  const [date, time] = utcText.split(" ");
  const [y, mo, d] = date.split("-").map(Number);
  const [h, mi, sec] = time.split(":");
  const [s, ms = "0"] = sec.split(".");
  return Date.UTC(y, mo - 1, d, Number(h), Number(mi), Number(s), Number(ms.padEnd(3, "0")));
};

const BAD_BEFORE_MS = (() => {
  const [y, m, d] = BAD_TIME_BEFORE.split("-").map(Number);
  return Date.UTC(y, m - 1, d) - OFFSET_MS; // the start of that local day, in UTC
})();

// A device whose clock was reset (year 2000) or runs ahead: before 1 January 2020 local, or more than a day ahead of now.
export function isBadPunchTime(utcText, nowMs) {
  const at = utcMs(utcText);
  return at < BAD_BEFORE_MS || at > nowMs + BAD_TIME_AHEAD_MS;
}

const text = (value, max) => {
  if (value === null || value === undefined) return null;
  const trimmed = String(value).trim();
  return trimmed === "" ? null : trimmed.slice(0, max);
};
const whole = (value) => (value !== null && value !== undefined && /^-?\d+$/.test(String(value).trim()) ? Number(value) : null);

// One ZK row -> the fields Ahanex keeps. `row` has id, emp_code, punch_time, punch_state, verify_type, terminal_sn, terminal_alias, area_alias.
export function normalizeZkRow(row, nowMs) {
  const punchedAt = zkLocalToUtc(row.punch_time);
  return {
    sourceId: Number(row.id),
    sourceCode: text(row.emp_code, 20) ?? "",
    punchedAt,
    punchState: text(row.punch_state, 5),
    verifyType: whole(row.verify_type),
    terminalSn: text(row.terminal_sn, 50),
    alias: text(row.terminal_alias, 50),
    area: text(row.area_alias, 120),
    badTime: isBadPunchTime(punchedAt, nowMs),
  };
}

// A batch of ZK rows (in id order) -> what to write. `matches` is a Map of emp_code text -> employment id.
export function planBatch(rows, matches, nowMs) {
  const punches = [];
  const terminals = new Map();
  const counts = { read: rows.length, matched: 0, unmatched: 0, badTime: 0 };
  let toSourceId = null;

  for (const row of rows) {
    const n = normalizeZkRow(row, nowMs);
    toSourceId = toSourceId === null ? n.sourceId : Math.max(toSourceId, n.sourceId);
    const employmentId = n.badTime ? null : (matches.get(n.sourceCode) ?? null);
    const matchStatus = n.badTime ? MATCH_STATUS.BAD_TIME : employmentId !== null ? MATCH_STATUS.MATCHED : MATCH_STATUS.UNMATCHED;
    if (matchStatus === MATCH_STATUS.BAD_TIME) counts.badTime += 1;
    else if (matchStatus === MATCH_STATUS.MATCHED) counts.matched += 1;
    else counts.unmatched += 1;
    punches.push({ sourceId: n.sourceId, sourceCode: n.sourceCode, employmentId, punchedAt: n.punchedAt, punchState: n.punchState, verifyType: n.verifyType, terminalSn: n.terminalSn, matchStatus });

    if (!n.badTime && n.terminalSn) {
      const known = terminals.get(n.terminalSn);
      const newer = !known || n.punchedAt >= known.lastPunchAt;
      terminals.set(n.terminalSn, {
        alias: newer ? (n.alias ?? known?.alias ?? null) : known.alias,
        area: newer ? (n.area ?? known?.area ?? null) : known.area,
        count: (known?.count ?? 0) + 1,
        lastPunchAt: newer ? n.punchedAt : known.lastPunchAt,
      });
    }
  }
  return { punches, terminals, counts, toSourceId };
}
