// The master's worked examples and the "Try your own" calculator. Pure. Every example runs the day-status engine with the rules on the form, and its
// sentence comes from explainDay: nothing is typed per example, so the examples can never disagree with what an employee gets.
import { SAMPLE_DATE } from "@/features/attendance/constants/attendance-rule-constants";
import { clockOn, deriveDay } from "@/features/attendance/rules/day-status";
import { explainDay } from "@/features/attendance/rules/day-explain";

const MINUTE = 60_000;
const SHIFT = { kind: "WORK", startTime: "09:00", endTime: "17:00" };
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const NOW_MS = clockOn(SAMPLE_DATE, "00:00") + 3 * 86_400_000; // three days later: the sample day is over

// "HH:MM" in India time for an instant.
export function clockText(ms) {
  const local = new Date(ms + 330 * MINUTE);
  return `${String(local.getUTCHours()).padStart(2, "0")}:${String(local.getUTCMinutes()).padStart(2, "0")}`;
}

const at = (time, minutes = 0, seconds = 0) => clockOn(SAMPLE_DATE, time) + minutes * MINUTE + seconds * 1000;
const join = (list) => (list.length > 0 ? list.map(clockText).join(", ") : "—");

function run(rules, { punches, plan = SHIFT, graceUsedBefore = 0 }) {
  const result = deriveDay({ date: SAMPLE_DATE, plan, punches, rules, graceUsedBefore, nowMs: NOW_MS, markUnauthorised: false }); // the examples are about the late / early numbers, not the time to regularise
  return { result, text: explainDay(result, rules, { graceUsedBefore }) };
}

// The examples for the rules on the form, for a 09:00-17:00 day shift. An example that cannot be shown with the current numbers (for instance a late
// within grace when the daily grace is 0) is left out. Each: { key, title, shiftText, inText, outText, graceBefore, result, text }.
export function buildExamples(rules) {
  const dayLimit = Number(rules.lateGraceDayMinutes) || 0;
  const monthLimit = Number(rules.lateGraceMonthMinutes) || 0;
  const tolerance = Number(rules.earlyToleranceMinutes) || 0;
  const gap = Number(rules.doubleTapMinutes) || 0;
  const examples = [];
  // ins: the punches on arrival, outs: the punches on leaving (both shown in the table)
  const add = (key, title, { ins = [], outs = [], plan, graceUsedBefore = 0 }, shiftText = "09:00–17:00") => {
    const { result, text } = run(rules, { punches: [...ins, ...outs], plan, graceUsedBefore });
    examples.push({ key, title, shiftText, inText: join(ins), outText: join(outs), graceBefore: graceUsedBefore, result, text });
  };

  const withinLate = Math.min(10, dayLimit);
  if (withinLate > 0) add("within-grace", "A few minutes late", { ins: [at("09:00", withinLate)], outs: [at("17:05")], graceUsedBefore: Math.max(0, Math.min(60, monthLimit - withinLate)) });
  add("over-day-limit", "Late beyond the daily limit", { ins: [at("09:00", dayLimit + 5)], outs: [at("17:00")] });
  const monthLate = Math.min(20, dayLimit);
  if (monthLate > 0) add("over-month-limit", "Late when the month’s grace is nearly used", { ins: [at("09:00", monthLate)], outs: [at("17:00")], graceUsedBefore: Math.max(0, monthLimit - monthLate + 1) });
  add("early-going", "Leaving early", { ins: [at("09:00")], outs: [at("17:00", -(tolerance + 20))] });
  const tapGapSeconds = gap >= 2 ? gap * 60 - 90 : Math.max(30, gap * 30); // two taps that a gap of this size joins; with a gap of 0 they stay two punches
  add("double-tap", "Double tap at the door", { ins: [at("08:58"), at("08:58", 0, tapGapSeconds)], outs: [at("17:02")] });
  add("missed-punch", "Only one punch", { ins: [at("09:00")] });
  add("absent", "No punch on a duty day", {});
  add("week-off", "Week off", { plan: { kind: "WEEKLY_OFF" } }, "Week off");
  return examples;
}

const validTime = (value) => typeof value === "string" && TIME.test(value);

// "Try your own": a shift, an in time, an out time (blank = no punch) and the grace used earlier this month. -> { result, text } | { error }.
export function tryOwn({ startTime, endTime, inTime = "", outTime = "", graceUsedBefore = 0 }, rules) {
  if (!validTime(startTime) || !validTime(endTime)) return { error: "Enter the shift start and end as hours and minutes, for example 09:00." };
  if (startTime === endTime) return { error: "The shift start and end are the same." };
  if (inTime !== "" && !validTime(inTime)) return { error: "Enter the in time as hours and minutes, for example 09:10." };
  if (outTime !== "" && !validTime(outTime)) return { error: "Enter the out time as hours and minutes, for example 17:05." };
  const grace = Number(graceUsedBefore);
  if (!Number.isInteger(grace) || grace < 0) return { error: "Enter the grace used earlier this month as whole minutes." };

  const night = endTime < startTime; // a shift that ends before it starts crosses midnight
  // On a night shift a clock time earlier than the start (and not later than the end) belongs to the next morning.
  const read = (time) => (night && time < startTime && time <= endTime ? clockOn(SAMPLE_DATE, time, 1) : clockOn(SAMPLE_DATE, time));
  const punches = [];
  if (inTime !== "") punches.push(read(inTime));
  if (outTime !== "") {
    const out = read(outTime);
    if (inTime !== "" && out < punches[0]) return { error: "The out time is before the in time." };
    punches.push(out);
  }
  return run(rules, { punches, plan: { kind: "WORK", startTime, endTime, crossesMidnight: night }, graceUsedBefore: grace });
}
