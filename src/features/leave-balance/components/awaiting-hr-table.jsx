import Link from "next/link";
import { CircleAlert } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Pager } from "@/components/common/pager";
import { shortDate } from "@/features/employee/components/employment-indicators";
import { CarryForwardDialog, LapseDialog } from "./carry-forward-dialog";

export const TRUNCATED_NOTICE = "Showing the newest 500 employees with a category change — older ones are not listed";
export const EMPTY_TEXT = "Nothing waiting for HR";

// The old balances held "awaiting HR" after a category change (the policy says HR decides): one row per employee and leave type, with Carry
// forward and Lapse. A row whose old year still has credits to be posted (`creditsPending`) cannot be decided yet: it says to run Process
// credits first and both buttons are off (the server refuses it too). Employees are shown by Emp No only. `items` is one page of
// leaveLedgerService.listAwaiting(); `truncated` is true when the service looked only at the newest 500 employees with a category change.
export function AwaitingHrTable({ items, truncated = false, page, pageSize, total, params = {} }) {
  return (
    <div className="flex flex-col gap-3">
      {truncated && (
        <Alert>
          <CircleAlert />
          <AlertDescription>{TRUNCATED_NOTICE}</AlertDescription>
        </Alert>
      )}

      {items.length === 0 ? (
        <p className="rounded-lg border p-6 text-center text-sm text-muted-foreground">{EMPTY_TEXT}</p>
      ) : (
        <>
          <div id="awaiting-hr-table" className="rounded-lg border">
            <Table className="min-w-[44rem]">
              <TableHeader>
                <TableRow>
                  <TableHead>Emp No</TableHead>
                  <TableHead>Name</TableHead>
                  <TableHead>Leave type</TableHead>
                  <TableHead>Old year</TableHead>
                  <TableHead className="text-right">Days waiting</TableHead>
                  <TableHead className="text-right">Decide</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((row) => (
                  <TableRow key={`${row.employmentId}|${row.leaveTypeId}|${row.cycleStart}`}>
                    <TableCell className="font-mono text-xs">{row.empNo}</TableCell>
                    <TableCell className="font-medium">{row.fullName}</TableCell>
                    <TableCell>{row.code ?? "—"}</TableCell>
                    <TableCell className="whitespace-nowrap">{shortDate(row.cycleStart)} – {shortDate(row.cycleEnd)}</TableCell>
                    <TableCell className="text-right tabular-nums">{row.remaining}</TableCell>
                    <TableCell>
                      <div className="flex flex-wrap items-center justify-end gap-2">
                        {row.creditsPending && (
                          <Link href="/hr/leave/process" className="text-xs text-muted-foreground underline underline-offset-2">Run Process credits first</Link>
                        )}
                        <CarryForwardDialog row={row} />
                        <LapseDialog row={row} />
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <Pager basePath="/hr/leave/awaiting" params={params} page={page} pageSize={pageSize} total={total} noun="old balances" />
        </>
      )}
    </div>
  );
}
