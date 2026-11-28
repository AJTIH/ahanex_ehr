import { MasterInfoDialog } from "@/components/common/master-info-dialog";

export function ShiftInfoDialog() {
  return (
    <MasterInfoDialog
      title="Shifts"
      whatIsIt="The list of duty patterns of the campus: work shifts with a start and end time (and an optional break and punch windows), and the days off (weekly off, other off). Each work shift is mapped to the departments that may use it: that mapping is the approved shift matrix."
      whatItsFor="Rosters, attendance and the punch machines read this list instead of having the times written into the program. A head of department can only give an employee a shift that is approved for the department. A shift that is no longer used is deactivated, not deleted, so past records keep their meaning; its department mapping is kept."
      example={<pre className="font-mono text-xs leading-relaxed">{"M    Morning  07:00-15:00  break 11:00-11:30\nN    Night    19:00-07:00  ends after midnight, night shift\nWO   Weekly off  (no times)"}</pre>}
    />
  );
}
