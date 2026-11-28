// The English sentence for a day's result (what the employee screen and the master's examples show). Pure. Every number in a sentence comes from the
// engine's result and the rules: nothing is typed per case, so a change of the policy wording happens in one place.
import { DAY_STATUS, DEFAULT_RULE_VALUES, MISSED_TREATMENT } from "@/features/attendance/constants/attendance-rule-constants";

const deductionText = (days) => {
  const halves = Math.round(days * 2);
  if (halves <= 0) return "";
  return halves === 1 ? "Half-day deduction." : "Two half-day deductions.";
};

function lateSentence(result, rules, graceUsedBefore) {
  const late = result.lateMinutes;
  if (result.lateWithoutReason) {
    const overDay = `${late} min is over the ${rules.lateGraceDayMinutes}-minute daily limit`;
    const overMonth = `${late} min would take the month's grace to ${graceUsedBefore + late} of ${rules.lateGraceMonthMinutes}`;
    const reason = result.lateReason === "BOTH" ? `${overDay} and ${overMonth.replace(`${late} min `, "")}` : result.lateReason === "MONTH" ? overMonth : overDay;
    return `Late without valid reason: ${reason}.`;
  }
  if (result.graceUsed > 0) return `Late ${late} min, within grace (grace used ${graceUsedBefore + result.graceUsed} of ${rules.lateGraceMonthMinutes} this month).`;
  return "";
}

// The time the employee gave for the punch they missed, for the approvers and the day's details ("Time given: in 09:00, out 17:00.").
function claimText(regularisation) {
  if (!regularisation) return "";
  const parts = [];
  if (regularisation.claimedIn) parts.push(`in ${String(regularisation.claimedIn).slice(0, 5)}`);
  if (regularisation.claimedOut) parts.push(`out ${String(regularisation.claimedOut).slice(0, 5)}`);
  return parts.length > 0 ? ` Time given: ${parts.join(", ")}.` : "";
}

const permittedText = (result) => (result.permission?.permittedFrom && result.permission?.permittedTo ? ` (${result.permission.permittedFrom} to ${result.permission.permittedTo})` : "");

// `rules` is the engine's rules object; `graceUsedBefore` the month's grace used on earlier days (the number the engine was given).
export function explainDay(result, rules, { graceUsedBefore = 0 } = {}) {
  switch (result.status) {
    case DAY_STATUS.PRESENT:
      return result.permissionUsed ? `Present. Left in the permitted hour with a one-hour permission${permittedText(result)}.` : "Present.";
    case DAY_STATUS.PRESENT_LATE_GRACE:
      return `Present. ${lateSentence(result, rules, graceUsedBefore)}${result.permissionUsed ? ` Left in the permitted hour with a one-hour permission${permittedText(result)}.` : ""}`;
    case DAY_STATUS.REGULARISED:
      return `Missed punch regularised: counted as a full day, with no deduction.${claimText(result.regularisation)}`;
    case DAY_STATUS.LATE_NO_REASON:
    case DAY_STATUS.EARLY_GOING:
    case DAY_STATUS.LATE_AND_EARLY: {
      const parts = [lateSentence(result, rules, graceUsedBefore)];
      if (result.earlyGoing) parts.push(`Early going ${result.earlyMinutes} min.`);
      parts.push(deductionText(result.deductionDays));
      return parts.filter(Boolean).join(" ");
    }
    case DAY_STATUS.ON_LEAVE:
      return `On ${result.leaveName ?? "leave"}.`;
    case DAY_STATUS.HALF_LEAVE:
      return `Half day of ${result.leaveName ?? "leave"}; the other half was worked.`;
    case DAY_STATUS.HALF_LEAVE_NO_PUNCH:
      return `Half day of ${result.leaveName ?? "leave"} and no punch for the other half.`;
    case DAY_STATUS.MISSED_PUNCH: {
      const days = rules.regularizeWithinDays ?? DEFAULT_RULE_VALUES.regularizeWithinDays;
      if (result.waitingRegularisation) return "Missed punch: a regularisation request for this day is waiting for approval.";
      if (result.unauthorised) return `Missed punch: unauthorised absence, not regularised within ${days} ${days === 1 ? "day" : "days"}.`;
      const treated = rules.missedPunchTreatment === MISSED_TREATMENT.FLAG_ONLY ? "" : ` Unauthorised absence unless regularised within ${days} ${days === 1 ? "day" : "days"}.`;
      return `Missed punch: only one punch was recorded.${treated}`;
    }
    case DAY_STATUS.ABSENT:
      if (result.waitingRegularisation) return "Absent so far: a regularisation request for this day is waiting for approval.";
      if (result.unauthorised) return "Unauthorised absence: no punch, no leave and nothing regularised in the time allowed.";
      if (result.waitingLeave) return "Absent so far: a leave application for this day is waiting for approval.";
      return "Absent: a duty day with no punch.";
    case DAY_STATUS.IN_PROGRESS:
      return "In progress: the shift is not over yet.";
    case DAY_STATUS.WEEK_OFF:
      return "Week off.";
    case DAY_STATUS.OTHER_OFF:
      return "Day off.";
    case DAY_STATUS.HOLIDAY:
      return "Holiday.";
    case DAY_STATUS.WORKED_ON_OFF:
      return "Punches on an off day.";
    case DAY_STATUS.NOT_ROSTERED:
      return "Not rostered: no published duty plan for this day.";
    case DAY_STATUS.FUTURE:
      return "Upcoming.";
    default:
      return "";
  }
}
