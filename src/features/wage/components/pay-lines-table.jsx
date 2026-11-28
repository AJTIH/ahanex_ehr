import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ChangePayLineDialog } from "./change-pay-line-dialog";
import { EndPayLineDialog } from "./end-pay-line-dialog";
import { VoidPayLineDialog } from "./void-pay-line-dialog";
import { formatRupees } from "./format-rupees";

// One group of pay lines (Earnings, Deductions or Upcoming) of one term. `canEdit` shows the buttons a line may be given (`canChange` / `canVoid` come from
// the service); the service checks both keys and every rule again. An amount is always "per month".
export function PayLinesTable({ title, lines, canEdit, emptyText = "None." }) {
  return (
    <section className="flex flex-col gap-2" aria-label={title}>
      <h2 className="font-heading text-base font-semibold">{title}</h2>
      <div className="rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Pay head</TableHead>
              <TableHead><span className="block text-right">Amount (per month)</span></TableHead>
              <TableHead>From</TableHead>
              <TableHead className="max-sm:hidden">To</TableHead>
              {canEdit && <TableHead><span className="block text-right">Actions</span></TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {lines.length === 0 ? (
              <TableRow>
                <TableCell colSpan={canEdit ? 5 : 4} className="h-16 text-center text-muted-foreground">{emptyText}</TableCell>
              </TableRow>
            ) : (
              lines.map((line) => (
                <TableRow key={line.id}>
                  <TableCell><span className="font-medium">{line.headName}</span></TableCell>
                  <TableCell><span className="block text-right tabular-nums">{formatRupees(line.amount)}</span></TableCell>
                  <TableCell><span className="font-mono text-xs">{line.effectiveFrom}</span></TableCell>
                  <TableCell className="max-sm:hidden"><span className="font-mono text-xs">{line.effectiveTo ?? "—"}</span></TableCell>
                  {canEdit && (
                    <TableCell>
                      <div className="flex flex-wrap items-center justify-end gap-1">
                        {line.canChange && <ChangePayLineDialog line={line} />}
                        {line.canChange && <EndPayLineDialog line={line} />}
                        {line.canVoid && <VoidPayLineDialog line={line} />}
                      </div>
                    </TableCell>
                  )}
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
    </section>
  );
}
