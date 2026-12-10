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
  return mostSpecific(rows.filter((r) => r.itemCode === itemCode && r.effectiveFrom <= onDate), bedId, payer);
}

// The same order of precedence for the rate of one head of a room type. A row: { id, roomTypeId, categoryId, bedId, payer, dayRate, hourlyRate, effectiveFrom }.
export function resolveHeadRate(rows, { roomTypeId, categoryId, bedId = null, payer, onDate }) {
  return mostSpecific(rows.filter((r) => r.roomTypeId === roomTypeId && r.categoryId === categoryId && r.effectiveFrom <= onDate), bedId, payer);
}

function mostSpecific(inForce, bedId, payer) {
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

// ---- heads ---------------------------------------------------------------------------------------------------------------------------
// The key of a head's line: the room-rent head keeps the key the period always had (so what was charged before is never charged again); another head adds
// the procedure category to it.
export const headKey = (baseKey, categoryId, isRoomRentHead) => (isRoomRentHead ? baseKey : `${baseKey}#${categoryId}`);

// The amount of one head for a period. A full period is the day rate. A part of a day (`partDay`, the partial-day policy only) is the hourly rate x the hours
// spent, never more than the day rate; with no hourly rate it is the day rate pro-rata (as before).
export function headAmount(row, fraction, { partDay = false } = {}) {
  if (partDay && Number(row.hourlyRate) > 0) {
    const byHours = Math.round(toPaise(row.hourlyRate) * fraction * 24);
    return fromPaise(Math.min(byHours, toPaise(row.dayRate)));
  }
  return amountOf(row.dayRate, fraction);
}

// ---- room rent details ---------------------------------------------------------------------------------------------------------------
// The charges that stand, grouped for the "Room rent details" table: one row per bed stay and charge head, and one per add-on.
//   stays:   [{ bedId, label, roomTypeName, allocatedAt, releasedAt|null }]   (oldest first, as the bed allocations)
//   charges: [{ id, kind, bedId, chargeDate, headName, itemCode, description, fraction, rate, amount, discountAmount, netAmount, status }]
// A room line belongs to the first stay in that bed whose days contain the charge date; a line that fits no stay is shown under "Other bed". Cancelled lines are
// left out, so the rows add up to the total of the lines that stand. Money stays in paise inside and is text outside.
export function rentDetails(stays, charges) {
  const standing = charges.filter((c) => c.status === "ACTIVE");
  const spans = stays.map((s, i) => ({ ...s, index: i, from: dateOfMinutes(clinicMinutes(s.allocatedAt)), to: s.releasedAt ? dateOfMinutes(clinicMinutes(s.releasedAt)) : null }));
  const groups = new Map();
  const add = (key, head, c) => {
    if (!groups.has(key)) groups.set(key, { ...head, fromDate: c.chargeDate, toDate: c.chargeDate, units: 0, partial: false, rate: c.rate, gross: 0, discount: 0, net: 0 });
    const g = groups.get(key);
    g.fromDate = c.chargeDate < g.fromDate ? c.chargeDate : g.fromDate;
    g.toDate = c.chargeDate > g.toDate ? c.chargeDate : g.toDate;
    g.units += Number(c.fraction);
    g.partial = g.partial || Number(c.fraction) !== 1;
    g.gross += toPaise(c.amount);
    g.discount += toPaise(c.discountAmount);
    g.net += toPaise(c.netAmount);
  };
  for (const c of standing) {
    if (c.kind === "ADDON") {
      add(`A${c.itemCode}`, { bed: "—", roomType: "Add-on", head: c.description, startedAt: null, endedAt: null }, c);
      continue;
    }
    const stay = spans.find((s) => s.bedId === c.bedId && c.chargeDate >= s.from && (s.to === null || c.chargeDate <= s.to));
    const head = c.headName ?? "Room rent";
    if (stay) add(`S${stay.index}#${head}#${c.rate}`, { bed: stay.label, roomType: stay.roomTypeName, head, startedAt: stay.allocatedAt, endedAt: stay.releasedAt }, c);
    else add(`O#${head}#${c.rate}`, { bed: "Other bed", roomType: "—", head, startedAt: null, endedAt: null }, c);
  }
  const rows = [...groups.values()].map((g) => ({ ...g, units: Number(g.units.toFixed(4)), gross: fromPaise(g.gross), discount: fromPaise(g.discount), net: fromPaise(g.net) }));
  return { rows, total: fromPaise([...groups.values()].reduce((t, g) => t + g.net, 0)) };
}

// ---- repricing after a room shift ----------------------------------------------------------------------------------------------------
// A replacement line keeps its period's key and adds "~<n>" (the cancelled line's key stays taken, so a period is never charged twice).
export const baseKey = (key) => String(key).replace(/~\d+$/, "");

// wanted: the room periods the stays now earn [{ key, chargeDate, bedId, roomTypeId, fraction }]; lines: the active room lines [{ id, periodKey, bedId, roomTypeId,
// fraction }]. A line stands when its period is still in the same bed and room type and the same part of the day; otherwise it is replaced by the period as it now
// is (wanted = null when the period no longer exists in this form, for example a head the new room type has no rate for).
export function repricePlan({ wanted, lines }) {
  const byKey = new Map(wanted.map((p) => [p.key, p]));
  const keep = [];
  const replace = [];
  for (const line of lines) {
    const p = byKey.get(baseKey(line.periodKey));
    const same = p && p.bedId === line.bedId && p.roomTypeId === line.roomTypeId && Math.abs(Number(p.fraction) - Number(line.fraction)) < 0.00005;
    if (same) keep.push(line);
    else replace.push({ line, wanted: p ?? null });
  }
  return { keep, replace };
}
