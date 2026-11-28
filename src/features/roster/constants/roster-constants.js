// Duty roster constants (plan: doc/plan/plan-hrm-duty-roster.md). Plain values only; no I/O.

export const RANGE_MAX_DAYS = 31; // one grid shows at most this many days, so a range touches at most two months
export const SAVE_MAX_CELLS = 2000; // changed cells in one save
export const COPY_MAX_CELLS = 20000; // cells one "copy from previous month" may write
export const GRID_PAGE_SIZE_MAX = 50; // employees on one grid page

export const PERIOD_STATUS = Object.freeze({ NONE: "NONE", DRAFT: "DRAFT", PUBLISHED: "PUBLISHED" });
export const ENTRY_SOURCE = Object.freeze({ MANUAL: "MANUAL", COPY: "COPY" });
export const HISTORY_KIND = Object.freeze({ PUBLISHED: "PUBLISHED", CHANGED: "CHANGED", ADDED: "ADDED", CLEARED: "CLEARED" });

// The policy keys the lock reads (hr.attendance_lock_day / hr.attendance_lock_time, migration 0052) and their defaults.
export const LOCK_SETTING_KEYS = Object.freeze({ day: "hr.attendance_lock_day", time: "hr.attendance_lock_time" });
export const LOCK_DEFAULTS = Object.freeze({ lockDay: 1, lockTime: "18:00" });

// Why "copy from previous month" left a cell alone.
export const COPY_SKIP_REASONS = Object.freeze({
  alreadyFilled: "already filled",
  notInDepartment: "not in this department on that day",
  shiftNotAllowed: "duty code no longer allowed",
  noSource: "nothing to copy",
});

export const LOCKED_MESSAGE = "This month is locked for attendance. Ask HR to correct it.";
export const CONFLICT_MESSAGE = "The roster was changed by someone else. Reload and try again.";
