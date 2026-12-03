// Pure room-rent rules: which rate applies on a day, and which charges a stay has earned so far. No database, no framework.
// All day arithmetic is on the clinic's clock (Asia/Kolkata, UTC+05:30, no daylight saving).

const CLINIC_OFFSET_MIN = 330;
const MIN_MS = 60_000;
const DAY_MIN = 1440;
const HOUR_MS = 3_600_000;

// "Clinic minutes": minutes since 1970-01-01 on the clinic's clock. A Date or an ISO string in, a whole number of minutes out.
export const clinicMinutes = (instant) => Math.floor(new Date(instant).getTime() / MIN_MS) + CLINIC_OFFSET_MIN;
export const fromClinicMinutes = (m) => new Date((m - CLINIC_OFFSET_MIN) * MIN_MS);

const dayOf = (m) => Math.floor(m / DAY_MIN); // the clinic day number
export const dateOfDay = (day) => new Date(day * DAY_MIN * MIN_MS).toISOString().slice(0, 10);
export const dateOfMinutes = (m) => dateOfDay(dayOf(m));

// "HH:MM" -> minutes after midnight.
const timeMinutes = (hhmm) => {
  const [h, m] = String(hhmm).split(":").map(Number);
  return h * 60 + (m || 0);
};

// ---- rates -------------------------------------------------------------------------------------------------------------------------
// A tariff row: { id, itemCode, bedId (null = the whole category), payer ("ALL" or a payer), rate ("1000.00"), effectiveFrom ("YYYY-MM-DD") }.
// The most specific row in force on the date wins: a bed's own rate for this payer, a bed's rate for all, the category's rate for this payer, the category's
// rate for all. Inside one level the latest effective date wins. null = no rate is set for that day.
export function resolveRate(rows, { itemCode, bedId = null, payer, onDate }) {
  const inForce = rows.filter((r) => r.itemCode === itemCode && r.effectiveFrom <= onDate);
  const pick = (matches) => matches.sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom) || b.id - a.id)[0] ?? null;
  const levels = [
    bedId != null ? (r) => r.bedId === bedId && r.payer === payer : null,
    bedId != null ? (r) => r.bedId === bedId && r.payer === "ALL" : null,
    (r) => r.bedId == null && r.payer === payer,
    (r) => r.bedId == null && r.payer === "ALL",
  ].filter(Boolean);
  for (const level of levels) {
    const found = pick(inForce.filter(level));
    if (found) return found;
  }
  return null;
}

export const toPaise = (amount) => Math.round(Number(amount) * 100);
export const fromPaise = (paise) => (paise / 100).toFixed(2);

// ---- charge periods ------------------------------------------------------------------------------------------------------------------
// stays: [{ bedId, category, start, end|null }] oldest first (the bed allocations of one admission; end null = still there). `now`: the instant charges are
// worked out to. policy: { policy, cutoffTime }. Returns the periods the stay has earned by `now`:
//   [{ key, chargeDate, bedId, category, fraction }]   `key` is unique within the admission, so a period is never charged twice.
export function chargePeriods(stays, now, { policy, cutoffTime = "12:00" }) {
  if (stays.length === 0) return [];
  const spans = stays.map((s) => ({ ...s, a: clinicMinutes(s.start), b: s.end ? clinicMinutes(s.end) : null }));
  const nowM = clinicMinutes(now);
  const first = spans[0].a;
  const lastEnd = spans.every((s) => s.b !== null) ? Math.max(...spans.map((s) => s.b)) : null; // the patient has left every bed
  const horizon = lastEnd === null ? nowM : Math.min(lastEnd, nowM);
  if (horizon < first) return [];
  const bedAt = (m) => spans.find((s) => s.a <= m && (s.b === null || m < s.b)) ?? null;

  if (policy === "CALENDAR_DAY") {
    const out = [];
    for (let d = dayOf(first); d <= dayOf(horizon); d += 1) {
      // The last instant of the day that the patient was in the hospital: end of the day, or `horizon` on the last day.
      const lastInstant = Math.min((d + 1) * DAY_MIN - 1, horizon === lastEnd ? horizon - 1 : horizon);
      const span = bedAt(Math.max(lastInstant, first)) ?? bedAt(Math.max(d * DAY_MIN, first));
      if (span) out.push({ key: `D${dateOfDay(d)}`, chargeDate: dateOfDay(d), bedId: span.bedId, category: span.category, fraction: 1 });
    }
    return out;
  }

  if (policy === "HOURS_24") {
    const out = [];
    for (let k = 0; first + k * DAY_MIN <= horizon && (lastEnd === null || first + k * DAY_MIN < lastEnd); k += 1) {
      const start = first + k * DAY_MIN;
      const span = bedAt(start);
      if (span) out.push({ key: `B${k + 1}`, chargeDate: dateOfMinutes(start), bedId: span.bedId, category: span.category, fraction: 1 });
    }
    return out;
  }

  if (policy === "CUTOFF") {
    const cut = timeMinutes(cutoffTime);
    const out = [];
    // Day 1 starts at the first allocation; a new day starts at every cut-off after it.
    const starts = [first];
    let next = dayOf(first) * DAY_MIN + cut;
    if (next <= first) next += DAY_MIN;
    for (; next <= horizon && (lastEnd === null || next < lastEnd); next += DAY_MIN) starts.push(next);
    starts.forEach((start, i) => {
      const span = bedAt(start);
      if (span) out.push({ key: `C${i + 1}`, chargeDate: dateOfMinutes(start), bedId: span.bedId, category: span.category, fraction: 1 });
    });
    return out;
  }

  if (policy === "PARTIAL_DAY") {
    const out = [];
    const today = dayOf(nowM);
    const finished = lastEnd !== null && lastEnd <= nowM;
    const lastDay = finished ? dayOf(lastEnd - 1) : today - 1; // only completed days: today's line appears tomorrow, so a line never changes
    for (let d = dayOf(first); d <= lastDay; d += 1) {
      for (const s of spans) {
        const from = Math.max(s.a, d * DAY_MIN);
        const to = Math.min(s.b ?? Infinity, (d + 1) * DAY_MIN, horizon);
        const minutes = to - from;
        if (minutes > 0) out.push({ key: `P${dateOfDay(d)}:${s.bedId}`, chargeDate: dateOfDay(d), bedId: s.bedId, category: s.category, fraction: Number((minutes / DAY_MIN).toFixed(4)) });
      }
    }
    return out;
  }

  throw new Error(`Unknown room rent policy ${policy}.`);
}

// The days an add-on is charged: every calendar date from its start through its end (or today, when it still runs). [{ key, chargeDate }]
export function addonDays(addon, today) {
  const out = [];
  const end = addon.toDate && addon.toDate < today ? addon.toDate : today;
  for (let d = addon.fromDate; d <= end; d = nextDate(d)) out.push({ key: `A${addon.code}:${d}`, chargeDate: d });
  return out;
}

export function nextDate(iso) {
  const t = new Date(`${iso}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + 1);
  return t.toISOString().slice(0, 10);
}

// Money: rate x fraction in paise, rounded to the nearest paisa.
export const amountOf = (rate, fraction) => fromPaise(Math.round(toPaise(rate) * fraction));

// A discount on a charge: a percentage (0-100) or an amount in rupees, never more than the charge.
export function discountOf(amount, discount) {
  const gross = toPaise(amount);
  const paise = discount.type === "PERCENT" ? Math.round((gross * Number(discount.value)) / 100) : toPaise(discount.value);
  return paise > gross ? null : fromPaise(paise);
}

export const HOURS = HOUR_MS;
