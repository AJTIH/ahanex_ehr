// Pure medicine rules: the times of a day's doses, the schedule of an order and the quantity a course needs. No database, no framework. Times are on the
// clinic's clock (Asia/Kolkata, UTC+05:30).

// The clock times of the doses of one day, by how many doses a day (1 to 6).
export const DOSE_TIMES = {
  1: ["08:00"],
  2: ["08:00", "20:00"],
  3: ["08:00", "14:00", "20:00"],
  4: ["06:00", "12:00", "18:00", "22:00"],
  5: ["06:00", "10:00", "14:00", "18:00", "22:00"],
  6: ["02:00", "06:00", "10:00", "14:00", "18:00", "22:00"],
};

export const addDays = (iso, n) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

// The last day of a course that starts on `startDate` and lasts `days` days.
export const endDateOf = (startDate, days) => addDays(startDate, days - 1);

// The doses of an order: [{ scheduledAt: Date }] for every day of the course, from `now` on (a dose of the first day that is already past is not scheduled).
// timesPerDay null (as needed) has none: those doses are added when they are given.
export function scheduleDoses({ startDate, durationDays, timesPerDay }, now = new Date()) {
  if (!timesPerDay) return [];
  const times = DOSE_TIMES[timesPerDay];
  if (!times) throw new Error(`Unsupported doses a day: ${timesPerDay}`);
  const out = [];
  for (let d = 0; d < durationDays; d += 1) {
    const date = addDays(startDate, d);
    for (const t of times) {
      const at = new Date(`${date}T${t}:00+05:30`);
      if (at.getTime() >= now.getTime() - 5 * 60 * 1000) out.push({ scheduledAt: at });
    }
  }
  return out;
}

// Units for the whole course: doses a day x days x units a dose, rounded up. null for an as-needed order.
export function estimateQuantity({ timesPerDay, durationDays, unitsPerDose }) {
  if (!timesPerDay) return null;
  return Math.ceil(timesPerDay * durationDays * Number(unitsPerDose) - 1e-9);
}

// First-expiry-first over the batches that have stock and are not expired. batches: [{ id, expiryDate, qtyOnHand }].
export function allocateFefo(batches, quantity) {
  const order = [...batches].filter((b) => b.qtyOnHand > 0).sort((a, b) => (a.expiryDate ?? "9999-12-31").localeCompare(b.expiryDate ?? "9999-12-31") || a.id - b.id);
  const allocations = [];
  let left = quantity;
  for (const b of order) {
    if (left <= 0) break;
    const take = Math.min(left, b.qtyOnHand);
    allocations.push({ batchId: b.id, quantity: take });
    left -= take;
  }
  return { allocations, shortage: Math.max(left, 0) };
}

// What the patient is charged for an issue: (issued - returned) x rate, in paise.
export const issueCharge = (issue) => Math.round(Number(issue.rate) * 100) * (issue.quantity - issue.returnedQty);
