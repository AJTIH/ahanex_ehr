import Link from "next/link";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { fromPaise, toPaise } from "@/features/inventory/rules/stock-rules";
import { stockService } from "@/features/inventory/services/stockService";
import { UNITS } from "../constants/inventory-constants";

export const metadata = { title: "Department stock — Ahanex" };

const dmy = (iso) => (iso ? iso.split("-").reverse().join("/") : null);
const EXPIRY = {
  EXPIRED: <Badge variant="outline" className="border-transparent bg-destructive/15 text-destructive">Expired</Badge>,
  NEAR: <Badge variant="outline" className="border-transparent bg-chart-3/20 text-chart-3">Near expiry</Badge>,
};

// The stock each store (a department with Store switched on) holds, batch by batch, one block per store, from the one stock table
// (department_stock). Stock gets into a store by a purchase receipt or a transfer (Stock -> Move -> Issue to a store). ?department=<id> shows one store.
export default async function DepartmentStockPage({ searchParams }) {
  const { department } = await searchParams;
  const actor = await requireUser();
  await requirePagePermission(actor, "INV.DEPTSTOCK.ACCESS"); // the menu itself
  const data = await stockService.departmentStock(actor, { departmentId: Number(department) > 0 ? Number(department) : null }); // View right checked in the service
  const byDepartment = new Map();
  for (const b of data.batches) {
    if (!byDepartment.has(b.departmentId)) byDepartment.set(b.departmentId, { name: b.departmentName, batches: [] });
    byDepartment.get(b.departmentId).batches.push(b);
  }

  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-col gap-0.5">
        <h1 className="font-heading text-2xl font-bold tracking-tight">Department stock</h1>
        <p className="text-sm text-muted-foreground">
          Stock held by each store (set in Settings → Departments). It reaches a store by a purchase receipt or when it is issued to the store from the Stock page.
        </p>
      </header>

      <div className="flex flex-wrap gap-1.5">
        <Link href="/clinic/inventory/department-stock" className={`rounded-md border px-2.5 py-1 text-sm ${department ? "text-muted-foreground hover:bg-muted" : "bg-muted font-medium"}`}>
          All
        </Link>
        {data.departments.map((d) => (
          <Link key={d.id} href={`/clinic/inventory/department-stock?department=${d.id}`} className={`rounded-md border px-2.5 py-1 text-sm ${Number(department) === d.id ? "bg-muted font-medium" : "text-muted-foreground hover:bg-muted"}`}>
            {d.name}
          </Link>
        ))}
        {data.departments.length === 0 && <p className="text-sm text-muted-foreground">No store yet. Switch on &ldquo;Store&rdquo; on a department.</p>}
      </div>

      {data.departments.length > 0 && byDepartment.size === 0 && (
        <Card size="sm">
          <CardContent className="py-8 text-center text-sm text-muted-foreground">No store holds any stock yet. Receive stock, or issue stock to a store from the Stock page.</CardContent>
        </Card>
      )}

      {[...byDepartment.entries()].map(([id, group]) => {
        const value = fromPaise(group.batches.reduce((t, b) => t + toPaise(b.value), 0));
        return (
          <Card key={id} size="sm">
            <CardHeader className="border-b">
              <CardTitle>{group.name}</CardTitle>
              <span className="ml-auto text-sm text-muted-foreground">Valued at cost {formatRupees(value)}</span>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Item</TableHead>
                    <TableHead>Batch</TableHead>
                    <TableHead>Expiry</TableHead>
                    <TableHead className="text-right">On hand</TableHead>
                    <TableHead className="text-right max-md:hidden">Value</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {group.batches.map((b) => (
                    <TableRow key={`${b.batchId}`}>
                      <TableCell className="font-medium">
                        {b.itemName} <span className="font-mono text-xs text-muted-foreground">{b.itemCode}</span>
                      </TableCell>
                      <TableCell className="font-mono text-xs">{b.batchNo}</TableCell>
                      <TableCell>
                        {dmy(b.expiryDate) ?? <span className="text-muted-foreground">—</span>} {EXPIRY[b.expiryState]}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {b.qtyOnHand} <span className="text-xs text-muted-foreground">{UNITS[b.unit] ?? b.unit}</span>
                      </TableCell>
                      <TableCell className="text-right tabular-nums max-md:hidden">{formatRupees(b.value)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
