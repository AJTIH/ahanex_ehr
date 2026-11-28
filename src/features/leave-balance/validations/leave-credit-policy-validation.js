import { z } from "zod";
import { CATEGORY_CHANGE_BALANCE, CATEGORY_CHANGE_YEAR, FIRST_CREDIT } from "@/features/leave-balance/constants/leave-balance-constants";

// The leave credit policy (settings S1a, S2, S3, S4 and the accrual start date). Shape and range only; what each choice means
// is decided by the rules under `rules/`.
export const ACCRUAL_START_MIN = "2000-01-01";
export const ACCRUAL_START_MAX = "2100-12-31";

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTH_DAY = /^(\d{2})-(\d{2})$/;
const NON_LEAP_YEAR = 2027; // "MM-DD" is read in a common year, so "02-29" is refused and "02-28" means the last day of February

// A real calendar date: "2027-02-30" is refused (Date.UTC would roll it into March, so the round trip must match).
function isRealDate(text) {
  const match = ISO_DATE.exec(text);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function isRealMonthDay(text) {
  const match = MONTH_DAY.exec(text);
  if (!match) return false;
  const [month, day] = [Number(match[1]), Number(match[2])];
  if (month < 1 || month > 12 || day < 1) return false;
  return day <= new Date(Date.UTC(NON_LEAP_YEAR, month, 0)).getUTCDate();
}

export const leaveCreditPolicySchema = z.object({
  accrualStartDate: z
    .string({ message: "Choose the accrual start date." })
    .refine(isRealDate, "Enter a valid date.")
    .refine((value) => value >= ACCRUAL_START_MIN && value <= ACCRUAL_START_MAX, "The date must be between 2000 and 2100."),
  commonYearEnd: z.string({ message: "Choose the common lapse date." }).refine(isRealMonthDay, "Enter a valid day and month, for example 12-31."),
  categoryChangeYear: z.enum(CATEGORY_CHANGE_YEAR, { message: "Choose one of the options." }),
  categoryChangeBalance: z.enum(CATEGORY_CHANGE_BALANCE, { message: "Choose one of the options." }),
  firstCredit: z.enum(FIRST_CREDIT, { message: "Choose one of the options." }),
});
