import { MasterInfoDialog } from "@/components/common/master-info-dialog";

export function HolidayInfoDialog() {
  return (
    <MasterInfoDialog
      title="Holidays"
      whatIsIt="The yearly holiday calendar of the campus: one row for each holiday, with its date, name and type (national holiday, festival or special holiday). The list shows one year at a time. A holiday applies to every institution of the campus unless it is limited: use the Institutions button on its row to tick the institutions it applies to (leave all unticked = every institution), and the Institution filter to see the holidays of one institution."
      whatItsFor="Attendance, rosters and leave read this calendar to know which days are holidays, instead of having the dates written into the program. A holiday that is no longer valid is deactivated, not deleted, so past records keep their meaning. The same date can carry two holidays with different names, but the same date and name only once: use one holiday and tick several institutions."
      example={<pre className="font-mono text-xs leading-relaxed">{"2026-01-26  Republic Day   National holiday\n2026-08-26  Onam         Festival\n2026-12-25  Christmas    Festival"}</pre>}
    />
  );
}
