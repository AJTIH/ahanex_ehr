// The SELECT statements of the leave / attendance master extraction (legacy medi_hrm, PRODUCTION). Fixed text only, each checked by
// assertSelectOnly() before it runs and in the unit test. Times are returned as 'HH:MM' text (the TIME part only: the legacy columns are
// datetimes whose date part means nothing), dates as 'YYYY-MM-DD' text. Design: doc/plan/design-hrm-leave-masters-import.md.
const T = (column) => `TIME_FORMAT(TIME(${column}), '%H:%i')`;

export const LEAVE_TYPE_SQL = `SELECT lvetype_slno, lvetype_desc, lvetype_code, half_day_allowed, status, is_lop, is_holiday, is_leave, common_leave
  FROM hrm_leave_type ORDER BY lvetype_slno`;

export const SHIFT_SQL = `SELECT shft_slno, shft_desc, shft_code, ${T("shft_chkin_time")} AS in_time, ${T("shft_chkout_time")} AS out_time, shft_cross_day,
       ${T("shft_chkin_start")} AS in_start, ${T("shft_chkin_end")} AS in_end, ${T("shft_chkout_start")} AS out_start, ${T("shft_chkout_end")} AS out_end,
       ${T("shft_brk_start")} AS brk_start, ${T("shft_brk_end")} AS brk_end, night_off_flag, shft_status
  FROM hrm_shift_mast ORDER BY shft_slno`;

export const HOLIDAY_SQL = `SELECT hld_slno, hld_desc, lvetype_slno, DATE_FORMAT(hld_date, '%Y-%m-%d') AS hld_date, hld_year, hld_status, special_type
  FROM hrm_yearly_holiday_list ORDER BY hld_slno`;

export const DEPARTMENT_SHIFT_SQL = `SELECT dept_shift_Slno, dept_id, sect_id, shft_code
  FROM hrm_department_shift_master ORDER BY dept_shift_Slno`;

export const ALL_LEAVE_MASTER_QUERIES = [LEAVE_TYPE_SQL, SHIFT_SQL, HOLIDAY_SQL, DEPARTMENT_SHIFT_SQL];
