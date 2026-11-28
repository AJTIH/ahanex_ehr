import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

// The team of a head of department for one month: one row per person with the month's counts, from the same engine as My attendance. `people` is
// [{ employmentId, empNo, fullName, departmentName, summary | null }]; `openParams` are the filters to keep on the link to a person (department,
// children, month, q, page) so the way back lands on the same list; `basePath` is the page the list belongs to (Team attendance or the Attendance report). Employees are identified by Emp No only.
// Days of approved leave: the figure when there is any, a muted dash when there is none.
const leave = (summary) => (Number(summary.leaveTenths) > 0 ? <span className="font-semibold tabular-nums">{summary.leaveDays}</span> : <span className="text-muted-foreground">—</span>);
const count = (value, tone) => <span className={value > 0 ? `font-semibold tabular-nums ${tone}` : "tabular-nums text-muted-foreground"}>{value}</span>;

export function TeamAttendanceTable({ people, openParams, basePath = "/hr/team-attendance" }) {
  if (people.length === 0) {
    return <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">No employees found for this selection.</p>;
  }
  const href = (person) => {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(openParams)) if (value !== undefined && value !== null && value !== "") query.set(key, String(value));
    const text = query.toString();
    return `${basePath}/${person.employmentId}${text ? `?${text}` : ""}`;
  };
  return (
    <div className="rounded-xl border" data-testid="team-table">
      <Table>
        <TableHeader>
          <TableRow className="bg-muted/40">
            <TableHead>Emp No</TableHead>
            <TableHead>Name</TableHead>
            <TableHead className="hidden lg:table-cell">Department</TableHead>
            <TableHead className="text-center">Present</TableHead>
            <TableHead className="text-center" title="Late, within the grace">Late (grace)</TableHead>
            <TableHead className="text-center" title="Late without valid reason">Late (counted)</TableHead>
            <TableHead className="text-center">Early going</TableHead>
            <TableHead className="text-center">Missed punch</TableHead>
            <TableHead className="text-center">Absent</TableHead>
            <TableHead className="text-center" title="Days of approved leave">Leave</TableHead>
            <TableHead className="text-center">Grace used</TableHead>
            <TableHead className="text-center">Half-day deductions</TableHead>
            <TableHead className="w-24"><span className="sr-only">Open</span></TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {people.map((person) => (
            <TableRow key={person.employmentId} data-emp-no={person.empNo}>
              <TableCell className="font-medium tabular-nums">{person.empNo}</TableCell>
              <TableCell>{person.fullName}</TableCell>
              <TableCell className="hidden lg:table-cell">{person.departmentName ?? "—"}</TableCell>
              {person.summary ? (
                <>
                  <TableCell className="text-center">{count(person.summary.present, "")}</TableCell>
                  <TableCell className="text-center">{count(person.summary.lateWithinGrace, "text-chart-3")}</TableCell>
                  <TableCell className="text-center">{count(person.summary.lateWithoutReason, "text-destructive")}</TableCell>
                  <TableCell className="text-center">{count(person.summary.earlyGoing, "text-destructive")}</TableCell>
                  <TableCell className="text-center">
                    {count(person.summary.missedPunch, "text-destructive")}
                    {Number(person.summary.missedUnauthorised) > 0 && <span className="block text-xs text-muted-foreground">of which {person.summary.missedUnauthorised} UA</span>}
                  </TableCell>
                  <TableCell className="text-center">
                    {count(person.summary.absent, "text-destructive")}
                    {Number(person.summary.unauthorised) > 0 && <span className="block text-xs text-muted-foreground">of which {person.summary.unauthorised} UA</span>}
                  </TableCell>
                  <TableCell className="text-center">{leave(person.summary)}</TableCell>
                  <TableCell className="text-center tabular-nums">{person.summary.graceUsed} of {person.summary.graceMonthLimit} min</TableCell>
                  <TableCell className="text-center">{count(person.summary.deductionDays, "text-destructive")}</TableCell>
                </>
              ) : (
                <TableCell colSpan={9} className="text-center text-muted-foreground">Not employed in this month</TableCell>
              )}
              <TableCell>
                <Button asChild variant="outline" size="sm">
                  <Link href={href(person)} aria-label={`Open attendance of Emp No ${person.empNo}`}>Open</Link>
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
