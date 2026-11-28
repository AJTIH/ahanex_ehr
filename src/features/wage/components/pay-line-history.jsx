import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatRupees } from "./format-rupees";

// Every other line of the term, newest first: ended lines and lines voided as "entered by mistake" (kept, never counted). Read only.
export function PayLineHistory({ lines }) {
  return (
    <section className="flex flex-col gap-2" aria-label="History">
      <h2 className="font-heading text-base font-semibold">History</h2>
      <div className="rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Pay head</TableHead>
              <TableHead><span className="block text-right">Amount (per month)</span></TableHead>
              <TableHead>From</TableHead>
              <TableHead>To</TableHead>
              <TableHead className="max-sm:hidden">Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {lines.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} className="h-16 text-center text-muted-foreground">No earlier pay lines.</TableCell>
              </TableRow>
            ) : (
              lines.map((line) => (
                <TableRow key={line.id}>
                  <TableCell><span className="font-medium">{line.headName}</span></TableCell>
                  <TableCell><span className="block text-right tabular-nums">{formatRupees(line.amount)}</span></TableCell>
                  <TableCell><span className="font-mono text-xs">{line.effectiveFrom}</span></TableCell>
                  <TableCell><span className="font-mono text-xs">{line.effectiveTo ?? "—"}</span></TableCell>
                  <TableCell className="max-sm:hidden">
                    {line.voidedAt ? (
                      <Badge variant="outline" className="border-transparent bg-chart-5/15 text-chart-5">Voided</Badge>
                    ) : (
                      <Badge variant="outline" className="border-transparent bg-muted text-muted-foreground">Ended</Badge>
                    )}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
    </section>
  );
}
