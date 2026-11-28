import { z } from "zod";
import { INTERVAL_MAX, INTERVAL_MIN } from "@/features/attendance/constants/attendance-constants";

// Shape and range of the Punch sync inputs. Whether an actor may act, and whether the start day may still change, is decided by punchSyncService.

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const START_MIN = "2020-01-01";

function isRealDate(text) {
  const match = ISO_DATE.exec(text);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

// "YYYY-MM-DD" of the campus day `offsetDays` from now (the start day may be at most tomorrow).
export function campusDay(nowMs = Date.now(), offsetDays = 0) {
  const local = new Date(nowMs + 330 * 60_000 + offsetDays * 86_400_000);
  return local.toISOString().slice(0, 10);
}

export const punchSyncSettingsSchema = z
  .object({
    enabled: z.boolean({ message: "Choose on or off." }),
    intervalMinutes: z.coerce.number({ message: "Enter the minutes between polls." }).int("Enter whole minutes.").min(INTERVAL_MIN, `Enter at least ${INTERVAL_MIN} minute.`).max(INTERVAL_MAX, `Enter at most ${INTERVAL_MAX} minutes.`),
    startDate: z.string({ message: "Enter the first day to import." }).refine(isRealDate, "Enter a real date."),
  })
  .superRefine((value, ctx) => {
    if (!isRealDate(value.startDate)) return;
    if (value.startDate < START_MIN) ctx.addIssue({ code: "custom", path: ["startDate"], message: "The first day cannot be before 1 January 2020." });
    if (value.startDate > campusDay(Date.now(), 1)) ctx.addIssue({ code: "custom", path: ["startDate"], message: "The first day cannot be after tomorrow." });
  });

export const terminalCountsSchema = z.object({
  terminalId: z.coerce.number({ message: "Choose a device." }).int().min(1),
  countsForAttendance: z.boolean({ message: "Choose on or off." }),
});

export const runsPageSchema = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(10),
});
