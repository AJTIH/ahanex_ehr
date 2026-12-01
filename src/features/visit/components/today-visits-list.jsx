import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Pager } from "@/components/common/pager";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { FitPageSize } from "@/components/common/fit-page-size";
import { VisitFilters } from "./visit-filters";
import { VisitRowActions } from "./visit-row-actions";

const PAYMENT_BADGE = {
  PAID: <Badge variant="outline" className="border-transparent bg-chart-2/15 text-chart-2">Paid</Badge>,
  PART: <Badge variant="outline" className="border-transparent bg-chart-3/15 text-chart-3">Part paid</Badge>,
  UNPAID: <Badge variant="outline" className="border-transparent bg-chart-5/15 text-chart-5">Unpaid</Badge>,
  NO_CHARGE: <Badge variant="outline" className="border-transparent bg-muted text-muted-foreground">No charge</Badge>,
  CANCELLED: <Badge variant="outline" className="border-transparent bg-muted text-muted-foreground">Cancelled</Badge>,
};

// "2026-12-01" -> "01 Dec 2026" (a plain DATE, no timezone shift).
function formatDate(iso) {
  const [y, m, d] = String(iso).split("-");
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${d} ${months[Number(m) - 1]} ${y}`;
}

// The visits table of the registration pages (visitService.searchVisits): filtered by date range, billed-by user and search, newest first,
// one server page at a time. The filters and the page live in the URL. `canOpenRecord` links the UHID to the patient file.
// `today` is the default date range; `basePath` is the page the pager links back to.
// `rights`: { canEditPatient, canCancel, canRefund } for the row menu. The rows per page fit the window height (FitPageSize puts ?size= in the URL).
export function TodayVisitsList({ result, basePath, today, canOpenRecord = false, rights = {} }) {
  const { items, total, page, pageSize, filters, billers } = result;
  const keep = {
    from: filters.from === today ? "" : filters.from,
    to: filters.to === today ? "" : filters.to,
    q: filters.q,
    billedBy: filters.billedBy ?? "",
    size: result.sized ? pageSize : "",
  };
  const filtered = filters.from !== today || filters.to !== today || filters.q !== "" || filters.billedBy;

  return (
    <Card>
      <CardHeader className="flex-col items-stretch gap-3 border-b">
        <div className="flex items-center">
          <CardTitle>{filtered ? "Visits" : "Today’s visits"}</CardTitle>
          <span className="ml-auto text-sm text-muted-foreground">{total} {total === 1 ? "visit" : "visits"}</span>
        </div>
        <VisitFilters filters={filters} billers={billers} today={today} size={result.sized ? pageSize : ""} />
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <FitPageSize tableId="visits-table" current={pageSize} />
        <div id="visits-table">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Visit date</TableHead>
              <TableHead>Visit</TableHead>
              <TableHead>UHID</TableHead>
              <TableHead>Patient</TableHead>
              <TableHead>Doctor</TableHead>
              <TableHead>Token / time</TableHead>
              <TableHead className="text-right">Bill</TableHead>
              <TableHead>Payment</TableHead>
              <TableHead>Billed by</TableHead>
              <TableHead className="w-10"><span className="sr-only">Actions</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.length === 0 ? (
              <TableRow>
                <TableCell colSpan={10} className="h-20 text-center text-muted-foreground">
                  {filtered ? "No visits match these filters." : "No patients have visited today yet."}
                </TableCell>
              </TableRow>
            ) : (
              items.map((v) => (
                <TableRow key={v.id} className={v.status === "CANCELLED" ? "text-muted-foreground" : undefined}>
                  <TableCell className="whitespace-nowrap text-sm">{formatDate(v.visitDate)}</TableCell>
                  <TableCell>
                    <div className="flex flex-col">
                      <Link href={`/clinic/visits/${v.id}/slip`} className="font-mono text-xs underline-offset-2 hover:underline" aria-label={`Open the slip of visit ${v.visitNo}`}>
                        {v.visitNo}
                      </Link>
                      <span className="text-xs text-muted-foreground">{v.visitType === "NEW" ? "New registration" : "Revisit"}</span>
                    </div>
                  </TableCell>
                  <TableCell className="font-mono text-xs">
                    {canOpenRecord ? (
                      <Link href={`/clinic/patients/${v.patientId}`} className="underline-offset-2 hover:underline">
                        {v.patientUhid}
                      </Link>
                    ) : (
                      v.patientUhid
                    )}
                  </TableCell>
                  <TableCell>
                    {v.patientName}
                    <span className="block text-xs text-muted-foreground">{v.patientMobile}</span>
                  </TableCell>
                  <TableCell>
                    {v.doctorName}
                    <span className="block text-xs text-muted-foreground">{v.sessionName}</span>
                  </TableCell>
                  <TableCell className="font-mono text-xs">{v.tokenNo ? `Token ${v.tokenNo}` : `${v.slotStart}–${v.slotEnd}`}</TableCell>
                  <TableCell className="text-right font-mono">{formatRupees(v.totalAmount)}</TableCell>
                  <TableCell>{PAYMENT_BADGE[v.paymentStatus]}</TableCell>
                  <TableCell className="text-sm">{v.billedByName ?? "—"}</TableCell>
                  <TableCell className="text-right">
                    <VisitRowActions visit={v} canEditPatient={Boolean(rights.canEditPatient)} canCancel={Boolean(rights.canCancel)} canRefund={Boolean(rights.canRefund)} />
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
        </div>
        <Pager basePath={basePath} params={keep} page={page} pageSize={pageSize} total={total} noun="visits" />
      </CardContent>
    </Card>
  );
}
