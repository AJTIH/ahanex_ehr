"use client";

import { useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { updateServicePolicyAction } from "../actions/ip-service-actions";

const when = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));

// The service desk: the orders waiting across the admissions (open one to enter the service), the admissions with the services charged so far, and the switch
// that allows or stops entering services without an order.
export function ServiceOverview({ pending, admissions, allowDirect, canSetPolicy, canPerform }) {
  const router = useRouter();
  const [busy, startTransition] = useTransition();

  function toggle(next) {
    startTransition(async () => {
      try {
        await unwrapAction(updateServicePolicyAction({ allowDirect: next }));
        notifySaved({ entity: "service policy", isEdit: true });
        router.refresh();
      } catch (error) {
        notifyError("Couldn't save", error?.message);
      }
    });
  }

  return (
    <div className="flex flex-col gap-3">
      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Orders waiting</CardTitle>
          {pending.length > 0 && <Badge variant="secondary">{pending.length}</Badge>}
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Patient</TableHead>
                <TableHead>Service</TableHead>
                <TableHead className="text-right">Qty</TableHead>
                <TableHead>Ordered</TableHead>
                <TableHead className="w-32" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {pending.length === 0 && (
                <TableRow>
                  <TableCell colSpan={5} className="py-8 text-center text-muted-foreground">
                    No order is waiting.
                  </TableCell>
                </TableRow>
              )}
              {pending.map((o) => (
                <TableRow key={o.id}>
                  <TableCell>
                    {o.patientName}
                    <span className="block font-mono text-xs text-muted-foreground">{o.ipNo}</span>
                  </TableCell>
                  <TableCell className="font-medium">
                    {o.procedureName}
                    <span className="block text-xs font-normal text-muted-foreground">{o.groupName}</span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{o.quantity}</TableCell>
                  <TableCell className="text-xs">
                    {when(o.orderedAt)}
                    <span className="block text-muted-foreground">{o.doctorName ?? o.orderedByName}</span>
                  </TableCell>
                  <TableCell>
                    <div className="flex justify-end">
                      <Button asChild size="sm" variant={canPerform ? "default" : "outline"}>
                        <Link href={`/ip/services?patient=${encodeURIComponent(o.ipNo)}${canPerform ? `&order=${o.id}` : ""}`}>{canPerform ? "Enter service" : "Open"}</Link>
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {canSetPolicy && (
        <Card size="sm">
          <CardContent>
            <Field orientation="horizontal">
              <Checkbox id="allowDirect" checked={allowDirect} disabled={busy} onCheckedChange={(c) => toggle(c === true)} />
              <div className="flex flex-col gap-0.5">
                <FieldLabel htmlFor="allowDirect" className="text-sm">Allow a service to be entered without a doctor&apos;s order</FieldLabel>
                <FieldDescription className="text-xs">When this is off, services can only be entered from an order.</FieldDescription>
              </div>
            </Field>
          </CardContent>
        </Card>
      )}

      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Admissions</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>IP no</TableHead>
                <TableHead>Patient</TableHead>
                <TableHead className="text-right">Services charged</TableHead>
                <TableHead className="text-right">Orders waiting</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {admissions.length === 0 && (
                <TableRow>
                  <TableCell colSpan={4} className="py-8 text-center text-muted-foreground">
                    No admission stands.
                  </TableCell>
                </TableRow>
              )}
              {admissions.map((a) => (
                <TableRow key={a.id}>
                  <TableCell>
                    <Link href={`/ip/services?patient=${encodeURIComponent(a.ipNo)}`} className="font-mono font-medium underline-offset-2 hover:underline">
                      {a.ipNo}
                    </Link>
                  </TableCell>
                  <TableCell>
                    {a.patientName}
                    <span className="block font-mono text-xs text-muted-foreground">{a.uhid}</span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatRupees(a.charged)} <span className="text-xs text-muted-foreground">({a.lines})</span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{a.openOrders > 0 ? a.openOrders : <span className="text-muted-foreground">—</span>}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
