"use client";

import { useState } from "react";
import Link from "next/link";
import { Pencil, Trash2 } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Pager } from "@/components/common/pager";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { cancelServiceBatchAction } from "../actions/ip-service-actions";
import { paths } from "../constants/service-constants";
import { EditEntryDialog } from "./edit-entry-dialog";
import { ReasonDialog } from "./reason-dialog";

const when = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));

// The service entries of the chosen dates, one row per Service #.   list: ipServiceService.entries()
export function EntryList({ list }) {
  const [deleting, setDeleting] = useState(null);
  const [editing, setEditing] = useState(null);
  const { rows, rights, from, to, today } = list;
  return (
    <Card size="sm">
      <CardContent className="flex flex-col gap-3">
        <form key={`${from}_${to}`} action={paths.home} className="flex flex-wrap items-end gap-2">
          <Field className="w-40 gap-1">
            <FieldLabel htmlFor="svcFrom" className="text-xs">From date</FieldLabel>
            <Input id="svcFrom" name="from" type="date" max={today} defaultValue={from} />
          </Field>
          <Field className="w-40 gap-1">
            <FieldLabel htmlFor="svcTo" className="text-xs">To date</FieldLabel>
            <Input id="svcTo" name="to" type="date" max={today} defaultValue={to} />
          </Field>
          <Button type="submit" variant="outline">Show</Button>
        </form>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Date</TableHead>
              <TableHead>Service #</TableHead>
              <TableHead>IP no</TableHead>
              <TableHead>UHID</TableHead>
              <TableHead>Patient</TableHead>
              <TableHead className="text-right">Total amount</TableHead>
              <TableHead>Entered by</TableHead>
              <TableHead className="w-20" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={8} className="py-8 text-center text-muted-foreground">No service was entered on these dates.</TableCell>
              </TableRow>
            )}
            {rows.map((r) => (
              <TableRow key={r.id}>
                <TableCell className="text-xs whitespace-nowrap">{when(r.entryAt)}</TableCell>
                <TableCell className="font-mono font-medium">{r.serviceNo}</TableCell>
                <TableCell>
                  <Link href={paths.patient(r.ipNo)} className="font-mono underline-offset-2 hover:underline">{r.ipNo}</Link>
                </TableCell>
                <TableCell className="font-mono text-xs">{r.uhid}</TableCell>
                <TableCell>{r.patientName}</TableCell>
                <TableCell className="text-right tabular-nums">{formatRupees(r.total)}</TableCell>
                <TableCell className="text-xs">{r.createdByName}</TableCell>
                <TableCell>
                  {r.standing && (
                    <div className="flex justify-end">
                      {rights.edit && (
                        <Button type="button" variant="ghost" size="icon-sm" aria-label={`Edit ${r.serviceNo}`} title="Edit" onClick={() => setEditing(r)}>
                          <Pencil />
                        </Button>
                      )}
                      {rights.cancel && (
                        <Button type="button" variant="ghost" size="icon-sm" className="text-destructive hover:text-destructive" aria-label={`Delete ${r.serviceNo}`} title="Delete" onClick={() => setDeleting(r)}>
                          <Trash2 />
                        </Button>
                      )}
                    </div>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <Pager basePath={paths.home} params={{ from, to }} page={list.page} pageSize={list.pageSize} total={list.total} noun="entries" />
      </CardContent>
      {editing && <EditEntryDialog entry={editing} onClose={() => setEditing(null)} />}
      {deleting && (
        <ReasonDialog
          title="Delete this service entry?"
          description={`${deleting.serviceNo} · ${deleting.patientName} · ${formatRupees(deleting.total)}. Its charges are cancelled; the record keeps them as cancelled.`}
          submitLabel="Delete entry"
          destructive
          onSubmit={(reason) => unwrapAction(cancelServiceBatchAction(deleting.id, { reason }))}
          onClose={() => setDeleting(null)}
        />
      )}
    </Card>
  );
}
