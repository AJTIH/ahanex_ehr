"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { collectCreditAction } from "../actions/ip-credit-collection-actions";
import { CollectPaymentDialog } from "./collect-payment-dialog";

const when = (iso) => (iso ? new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium" }).format(new Date(iso)) : "—");

// The discharge bills to collect, cash and credit; Collect takes a payment against one.   rows: ipCreditCollectionService.list().rows
export function CreditTable({ rows, canCollect }) {
  const router = useRouter();
  const [open, setOpen] = useState(null);
  return (
    <>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Patient</TableHead>
            <TableHead>IP no</TableHead>
            <TableHead>Pay type</TableHead>
            <TableHead>Credit customer</TableHead>
            <TableHead>Discharged</TableHead>
            <TableHead>Billed</TableHead>
            <TableHead className="text-right">Credit amount</TableHead>
            <TableHead className="text-right">Owed now</TableHead>
            <TableHead className="w-28" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.length === 0 && (
            <TableRow>
              <TableCell colSpan={9} className="py-8 text-center text-muted-foreground">Nothing is waiting to be collected.</TableCell>
            </TableRow>
          )}
          {rows.map((r) => (
            <TableRow key={r.id}>
              <TableCell className="font-medium">{r.patientName}<span className="block font-mono text-xs font-normal text-muted-foreground">{r.uhid}</span></TableCell>
              <TableCell className="font-mono">{r.ipNo}</TableCell>
              <TableCell><Badge variant="outline" className={`border-transparent ${r.payType === "CREDIT" ? "bg-chart-4/15 text-chart-4" : "bg-chart-1/15 text-chart-1"}`}>{r.payType === "CREDIT" ? "Credit" : "Cash"}</Badge></TableCell>
              <TableCell>{r.creditCustomerName ?? "—"}</TableCell>
              <TableCell>{when(r.dischargedAt)}</TableCell>
              <TableCell>{when(r.billedAt)}</TableCell>
              <TableCell className="text-right tabular-nums">{r.payType === "CREDIT" ? formatRupees(r.creditAmount) : "—"}</TableCell>
              <TableCell className="text-right font-medium tabular-nums text-chart-3">{formatRupees(r.balance)}</TableCell>
              <TableCell className="text-right">
                {canCollect && <Button type="button" size="sm" onClick={() => setOpen(r)}>Collect</Button>}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {open && (
        <CollectPaymentDialog
          title={open.payType === "CREDIT" ? "Collect credit" : "Collect receipt"}
          patient={{ admissionId: open.admissionId, ipNo: open.ipNo, patientName: open.patientName }}
          balance={open.balance}
          action={collectCreditAction}
          onClose={() => {
            setOpen(null);
            router.refresh();
          }}
        />
      )}
    </>
  );
}
