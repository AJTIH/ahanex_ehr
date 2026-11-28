import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

const HIDE_BELOW = { sm: "max-sm:hidden", md: "max-md:hidden", lg: "max-lg:hidden" };

// The Wages list: one page of employees (the SERVER pages and filters it). It holds NO amount, total or percentage. The "Pay lines" column exists only
// when the actor holds both keys (`showCounts`); a row outside that scope has no count. The detail page applies the keys again.
export function WagesTable({ items, showCounts, emptyMessage = "No employee matches the search or filters." }) {
  const columns = showCounts ? 7 : 6;
  return (
    <div id="wages-table" className="rounded-md border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Emp No</TableHead>
            <TableHead>Name</TableHead>
            <TableHead className={HIDE_BELOW.lg}>Organization</TableHead>
            <TableHead className={HIDE_BELOW.md}>Department</TableHead>
            <TableHead className={HIDE_BELOW.sm}>Designation</TableHead>
            {showCounts && <TableHead>Pay lines</TableHead>}
            <TableHead><span className="block text-right">Wages</span></TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.length === 0 ? (
            <TableRow>
              <TableCell colSpan={columns} className="h-24 text-center text-muted-foreground">{emptyMessage}</TableCell>
            </TableRow>
          ) : (
            items.map((e) => (
              <TableRow key={e.id}>
                <TableCell><span className="font-mono text-xs">{e.employee_no}</span></TableCell>
                <TableCell><span className="font-medium">{e.full_name}</span></TableCell>
                <TableCell className={HIDE_BELOW.lg}>{e.organization_name}</TableCell>
                <TableCell className={HIDE_BELOW.md}>{e.department_name ?? "—"}</TableCell>
                <TableCell className={HIDE_BELOW.sm}>{e.designation_name ?? "—"}</TableCell>
                {showCounts && <TableCell>{e.lineCount === null || e.lineCount === undefined ? <span className="text-muted-foreground">—</span> : <span className="tabular-nums">{e.lineCount}</span>}</TableCell>}
                <TableCell>
                  <div className="flex justify-end">
                    <Button asChild variant="outline" size="sm">
                      <Link href={`/hr/wages/${e.id}`} aria-label={`Open the wages of ${e.full_name}`}>
                        Open
                        <ChevronRight />
                      </Link>
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </div>
  );
}
