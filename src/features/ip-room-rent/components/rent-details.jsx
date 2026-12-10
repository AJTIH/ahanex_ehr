import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";

const dmy = (iso) => iso.split("-").reverse().join("/");
// A bed stay's start and end are instants (UTC); the clinic reads them on its own clock.
const stamp = (instant) =>
  new Date(instant).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true });
const days = (row) => (row.partial ? `${(row.units * 24).toFixed(1)} h` : String(row.units));

// "Room rent details": for each bed the patient lay in, what each charge head came to: from, to, rate, days or hours, total and discount.   details: roomRentService.forAdmission().details
export function RentDetails({ details }) {
  const { rows, total } = details;
  if (rows.length === 0) return null;
  return (
    <Card size="sm">
      <CardHeader className="border-b">
        <CardTitle>Room rent details</CardTitle>
        <span className="text-xs text-muted-foreground">By bed and charge head, for the lines that stand.</span>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Bed</TableHead>
              <TableHead>Room type</TableHead>
              <TableHead>Charge head</TableHead>
              <TableHead className="max-md:hidden">From</TableHead>
              <TableHead className="max-md:hidden">To</TableHead>
              <TableHead className="text-right">Rate / day</TableHead>
              <TableHead className="text-right">Days / hr</TableHead>
              <TableHead className="text-right">Total rent</TableHead>
              <TableHead className="text-right max-md:hidden">Discount</TableHead>
              <TableHead className="text-right">Net</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r, i) => (
              <TableRow key={i}>
                <TableCell className="font-medium">{r.bed}</TableCell>
                <TableCell>{r.roomType}</TableCell>
                <TableCell>{r.head}</TableCell>
                <TableCell className="max-md:hidden">{r.startedAt ? stamp(r.startedAt) : dmy(r.fromDate)}</TableCell>
                <TableCell className="max-md:hidden">{r.startedAt ? (r.endedAt ? stamp(r.endedAt) : "Now") : dmy(r.toDate)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatRupees(r.rate)}</TableCell>
                <TableCell className="text-right tabular-nums">{days(r)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatRupees(r.gross)}</TableCell>
                <TableCell className="text-right tabular-nums max-md:hidden">{Number(r.discount) > 0 ? formatRupees(r.discount) : "—"}</TableCell>
                <TableCell className="text-right font-medium tabular-nums">{formatRupees(r.net)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell colSpan={9} className="font-medium">Total</TableCell>
              <TableCell className="text-right font-semibold tabular-nums">{formatRupees(total)}</TableCell>
            </TableRow>
          </TableFooter>
        </Table>
      </CardContent>
    </Card>
  );
}
