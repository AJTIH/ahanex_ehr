import { Pager } from "@/components/common/pager";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { shortDate } from "@/features/employee/components/employment-indicators";
import { creditModeText, kindText, signedDays } from "@/features/leave-balance/constants/ledger-text";
import { OpeningAdjustDialog } from "./opening-adjust-dialog";

// One employee's leave: who, the leave types their current category allows (how each is credited, credited, used, balance) and the
// ledger, newest first, 50 to a page. The figures are the decimal text the ledger service returned; nothing is recomputed here. Opening
// balance and Adjust are offered only when `canAdjust` (HR.LEAVE.ADJUST held campus-wide); the service checks it again. Employees are
// shown by Emp No only.
export function LeaveEmployeeView({ data, canAdjust = false, today, basePath }) {
  const { header, allowed, ledger } = data;
  const leaveTypes = allowed.map((type) => ({ leaveTypeId: type.leaveTypeId, code: type.code, name: type.name }));

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-wrap items-center justify-between gap-3" aria-label="Employee">
        <div className="flex flex-col gap-0.5">
          <p className="text-lg font-semibold">{header.fullName}</p>
          <p className="text-sm text-muted-foreground">Emp No <span className="font-mono">{header.empNo}</span></p>
        </div>
        {canAdjust && (
          <div className="flex flex-wrap items-center gap-2">
            <OpeningAdjustDialog mode="opening" employmentId={header.employmentId} leaveTypes={leaveTypes} today={today} />
            <OpeningAdjustDialog mode="adjust" employmentId={header.employmentId} leaveTypes={leaveTypes} today={today} />
          </div>
        )}
      </section>

      <section className="flex flex-col gap-2" aria-label="Allowed leaves">
        <h2 className="text-base font-semibold">Allowed leaves</h2>
        <div className="rounded-lg border">
          <Table className="min-w-[40rem]">
            <TableHeader>
              <TableRow>
                <TableHead>Leave type</TableHead>
                <TableHead>How it is credited</TableHead>
                <TableHead className="text-right">Credited</TableHead>
                <TableHead className="text-right">Used</TableHead>
                <TableHead className="text-right">Balance</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {allowed.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="h-20 text-center text-sm text-muted-foreground">No leave type is allowed for this employee&apos;s current category.</TableCell>
                </TableRow>
              ) : (
                allowed.map((type) => (
                  <TableRow key={type.leaveTypeId}>
                    <TableCell>
                      <span className="font-medium">{type.name}</span> <span className="font-mono text-xs text-muted-foreground">{type.code}</span>
                    </TableCell>
                    <TableCell className="text-sm">{creditModeText(type.creditMode, type.daysPerYear)}</TableCell>
                    <TableCell className="text-right tabular-nums">{type.credited}</TableCell>
                    <TableCell className="text-right tabular-nums">{type.used}</TableCell>
                    <TableCell className={`text-right font-medium tabular-nums ${type.balance.startsWith("-") ? "text-destructive" : ""}`}>{type.balance}</TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </section>

      <section className="flex flex-col gap-2" aria-label="Leave ledger">
        <h2 className="text-base font-semibold">Ledger</h2>
        <div className="rounded-lg border">
          <Table className="min-w-[40rem]">
            <TableHeader>
              <TableRow>
                <TableHead>Date</TableHead>
                <TableHead>Leave type</TableHead>
                <TableHead>Entry</TableHead>
                <TableHead className="text-right">Days</TableHead>
                <TableHead>Note</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {ledger.items.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="h-20 text-center text-sm text-muted-foreground">No ledger entries yet.</TableCell>
                </TableRow>
              ) : (
                ledger.items.map((entry) => (
                  <TableRow key={entry.id}>
                    <TableCell className="whitespace-nowrap">{shortDate(entry.effectiveOn)}</TableCell>
                    <TableCell>{entry.code ?? "—"}</TableCell>
                    <TableCell>{kindText(entry.entryKind, entry.days)}</TableCell>
                    <TableCell className={`text-right tabular-nums ${entry.days.startsWith("-") ? "text-destructive" : "text-success"}`}>{signedDays(entry.days)}</TableCell>
                    <TableCell className="max-w-64 whitespace-normal text-sm text-muted-foreground">{entry.note ?? ""}</TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
        <Pager basePath={basePath} params={{}} page={ledger.page} pageSize={ledger.pageSize} total={ledger.total} noun="entries" />
      </section>
    </div>
  );
}
