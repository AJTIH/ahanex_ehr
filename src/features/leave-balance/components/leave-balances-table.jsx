import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Pager } from "@/components/common/pager";

// One page of the Balances list: Emp No, name, one column per leave type that appears in THIS page's data (its balance, as the ledger
// service returned it: decimal text, never recomputed here) and a link to the employee's leave page. Employees are shown by Emp No only.
// `params` are the filters to keep in the pager's links. An employee without ledger rows of a type shows "—" in that column.
export function LeaveBalancesTable({ items, page, pageSize, total, params = {}, basePath = "/hr/leave/balances", emptyMessage = "No employee to show." }) {
  const types = new Map();
  for (const item of items) for (const entry of item.balances) if (!types.has(entry.leaveTypeId)) types.set(entry.leaveTypeId, entry.code ?? "Leave");
  const columns = [...types].sort((a, b) => String(a[1]).localeCompare(String(b[1])));

  return (
    <div className="flex flex-col gap-3">
      <div id="leave-balances-table" className="rounded-lg border">
        <Table className="min-w-[32rem]">
          <TableHeader>
            <TableRow>
              <TableHead>Emp No</TableHead>
              <TableHead>Name</TableHead>
              {columns.map(([leaveTypeId, code]) => (
                <TableHead key={leaveTypeId} className="text-right">{code}</TableHead>
              ))}
              <TableHead className="text-right">Leave page</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.length === 0 ? (
              <TableRow>
                <TableCell colSpan={columns.length + 3} className="h-20 text-center text-sm text-muted-foreground">{emptyMessage}</TableCell>
              </TableRow>
            ) : (
              items.map((item) => {
                const byType = new Map(item.balances.map((entry) => [entry.leaveTypeId, entry]));
                return (
                  <TableRow key={item.employmentId}>
                    <TableCell className="font-mono text-xs">{item.empNo}</TableCell>
                    <TableCell className="font-medium">{item.fullName}</TableCell>
                    {columns.map(([leaveTypeId, code]) => {
                      const entry = byType.get(leaveTypeId);
                      if (!entry) return <TableCell key={leaveTypeId} className="text-right text-muted-foreground">—</TableCell>;
                      return (
                        <TableCell key={leaveTypeId} className={`text-right tabular-nums ${entry.balance.startsWith("-") ? "text-destructive" : ""}`}>
                          <span className="sr-only">{code} </span>
                          {entry.balance}
                        </TableCell>
                      );
                    })}
                    <TableCell className="text-right">
                      <Button asChild variant="outline" size="sm">
                        <Link href={`${basePath}/${item.employmentId}`} aria-label={`Leave page of Emp No ${item.empNo}`}>Open</Link>
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>
      <Pager basePath={basePath} params={params} page={page} pageSize={pageSize} total={total} noun="employees" />
    </div>
  );
}
