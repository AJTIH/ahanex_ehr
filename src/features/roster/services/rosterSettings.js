import "server-only";
import * as appSettingsRepository from "@/features/auth/repositories/appSettingsRepository";
import { LOCK_DEFAULTS, LOCK_SETTING_KEYS } from "@/features/roster/constants/roster-constants";

// The attendance lock settings of the HR policy page (hr.attendance_lock_day, hr.attendance_lock_time), parsed. A missing or
// malformed value falls back to the default (day 1, 18:00) the same way hrPolicyService does, so the lock is never undefined.
export async function getLockSettings(conn) {
  const [rawDay, rawTime] = await Promise.all([
    appSettingsRepository.getSetting(LOCK_SETTING_KEYS.day, conn),
    appSettingsRepository.getSetting(LOCK_SETTING_KEYS.time, conn),
  ]);
  const day = Number.parseInt(rawDay ?? "", 10);
  const time = /^([01]\d|2[0-3]):[0-5]\d$/.test(rawTime ?? "") ? rawTime : LOCK_DEFAULTS.lockTime;
  return { lockDay: Number.isInteger(day) && day >= 1 && day <= 31 ? day : LOCK_DEFAULTS.lockDay, lockTime: time };
}
