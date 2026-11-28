// Attendance constants (design: doc/plan/design-hrm-attendance-punches.md). Plain values only; no I/O.

export const PUNCH_BATCH_SIZE = 5000; // ZK rows read and written in one transaction
export const PUNCH_MAX_BATCHES = 20; // batches one run may take (100,000 punches)
export const REMATCH_LIMIT = 5000; // unmatched punches looked at again on each run
export const INTERVAL_MIN = 1; // minutes between polls
export const INTERVAL_MAX = 60;
export const WORKER_ALIVE_SECONDS = 180; // a heartbeat older than this means the worker is not running

export const MATCH_STATUS = Object.freeze({ MATCHED: "MATCHED", UNMATCHED: "UNMATCHED", BAD_TIME: "BAD_TIME" });
export const RUN_STATUS = Object.freeze({ RUNNING: "RUNNING", OK: "OK", FAILED: "FAILED", SKIPPED: "SKIPPED" });
export const RUN_TRIGGER = Object.freeze({ SCHEDULE: "SCHEDULE", MANUAL: "MANUAL" });

// The ZK software stores the device's local time (India, UTC+05:30, no daylight saving).
export const ZK_LOCAL_OFFSET_MINUTES = 330;
// A punch earlier than this local day, or more than a day ahead of now, comes from a device whose clock is wrong.
export const BAD_TIME_BEFORE = "2020-01-01";
export const BAD_TIME_AHEAD_MS = 86_400_000;

export const GENERIC_SOURCE_ERROR = "The ZK database could not be read.";
export const SYNC_PAGE_PATH = "/settings/hrm/punch-sync";

// The Attendance sheet (month grid for HR): people per page on screen, and the most people one Excel / PDF file may hold.
export const SHEET_PAGE_SIZE = 50;
export const MAX_SHEET_PEOPLE = 1500;
export const SHEET_CHUNK = 100; // people whose day rows are read together (readTeamDayRows reads once per chunk, never per person)
