"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus, X } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { ReasonDialog } from "@/features/ip-service/components/reason-dialog";
import { billInvestigationsAction, cancelInvestigationAction, collectInvestigationAction } from "../actions/ip-investigation-actions";
import { CHARGED_STATUSES } from "../constants/investigation-constants";

const when = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));

function useRun() {
  const router = useRouter();
  const [error, setError] = useState(null);
  const [pending, startTransition] = useTransition();
  const run = (task, failTitle) =>
    startTransition(async () => {
      setError(null);
      try {
        await task();
        router.refresh();
      } catch (e) {
        const message = e?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError(failTitle, message);
      }
    });
  return { error, setError, pending, run };
}

// Choose the tests and bill them at once.
function BillForm({ admission, tests }) {
  const [picked, setPicked] = useState([]);
  const [search, setSearch] = useState("");
  const { error, setError, pending, run } = useRun();
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? tests.filter((t) => `${t.code} ${t.name} ${t.groupName}`.toLowerCase().includes(q)) : tests;
  }, [tests, search]);
  const total = tests.filter((t) => picked.includes(t.id)).reduce((sum, t) => sum + Math.round(Number(t.rate) * 100), 0) / 100;

  function save(event) {
    event.preventDefault();
    if (pending) return;
    if (picked.length === 0) return setError("Choose at least one test.");
    run(async () => {
      await unwrapAction(billInvestigationsAction({ admissionId: admission.id, procedureIds: picked }));
      notifySaved({ entity: "investigation bill", name: admission.ipNo, isEdit: false });
      setPicked([]);
      setSearch("");
    }, "Couldn't bill the tests");
  }

  return (
    <form onSubmit={save}>
      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Bill investigations</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <Field className="max-w-sm gap-1">
            <FieldLabel htmlFor="invSearch" className="text-xs">Find a test</FieldLabel>
            <Input id="invSearch" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name, code or group" autoComplete="off" />
          </Field>
          <div className="flex max-h-56 flex-col gap-1 overflow-y-auto rounded-md border p-2">
            {tests.length === 0 && <p className="p-2 text-sm text-muted-foreground">No test is set up. Tick “Investigation group” on a group in Clinic → Masters and add its procedures.</p>}
            {shown.map((t) => (
              <FieldLabel key={t.id} className="flex w-full cursor-pointer items-center gap-2 rounded px-1 py-1 text-sm font-normal hover:bg-muted">
                <Checkbox checked={picked.includes(t.id)} onCheckedChange={(c) => setPicked((p) => (c === true ? [...p, t.id] : p.filter((x) => x !== t.id)))} />
                <span className="flex-1">
                  {t.name} <span className="text-xs text-muted-foreground">{t.groupName}</span>
                </span>
                <span className="text-xs tabular-nums text-muted-foreground">{formatRupees(t.rate)}</span>
              </FieldLabel>
            ))}
          </div>
          <div className="flex items-center justify-end gap-3">
            <p className="text-sm font-semibold tabular-nums">Total {formatRupees(total)}</p>
            <Button type="submit" disabled={pending}>{pending ? "Saving..." : "Save bill"}</Button>
          </div>
          {error && <FieldError className="text-xs">{error}</FieldError>}
        </CardContent>
      </Card>
    </form>
  );
}

// The laboratory and radiology tests billed to an admission, the total on top; "Add investigation" opens the form.   data: ipInvestigationService.billing()
export function InvestigationBilling({ data }) {
  const { admission, orders, total, rights, tests } = data;
  const [adding, setAdding] = useState(false);
  const [cancelling, setCancelling] = useState(null);
  const { pending, run } = useRun();
  return (
    <div className="flex flex-col gap-3">
      {rights.add && adding && <BillForm admission={admission} tests={tests} />}
      <Card size="sm">
        <CardHeader className="flex flex-wrap items-center gap-3 border-b">
          <CardTitle>Investigation billed</CardTitle>
          <div className="ml-auto flex flex-wrap items-center gap-3">
            <p className="flex items-baseline gap-2">
              <span className="text-xs text-muted-foreground">Total amount</span>
              <span className="text-lg font-semibold text-primary tabular-nums">{formatRupees(total)}</span>
            </p>
            {rights.add && (
              <Button type="button" size="sm" variant={adding ? "outline" : "default"} aria-expanded={adding} onClick={() => setAdding((v) => !v)}>
                {adding ? <X /> : <Plus />} {adding ? "Close entry" : "Add investigation"}
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>When</TableHead>
                <TableHead>Test</TableHead>
                <TableHead>Doctor</TableHead>
                <TableHead className="text-right">Amount</TableHead>
                <TableHead className="w-24" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {orders.length === 0 && (
                <TableRow>
                  <TableCell colSpan={5} className="py-8 text-center text-muted-foreground">No laboratory or radiology investigation billed yet.</TableCell>
                </TableRow>
              )}
              {orders.map((o) => {
                const charged = CHARGED_STATUSES.includes(o.status);
                return (
                  <TableRow key={o.id} className={o.status === "CANCELLED" ? "text-muted-foreground" : undefined}>
                    <TableCell className="text-xs whitespace-nowrap">{when(o.collectedAt ?? o.orderedAt)}</TableCell>
                    <TableCell>
                      {o.procedureName} <span className="text-xs text-muted-foreground">{o.groupName}</span>
                      {o.status === "CANCELLED" && <Badge variant="outline" className="ml-2">Cancelled</Badge>}
                      {o.status === "ORDERED" && <Badge variant="outline" className="ml-2">Not billed</Badge>}
                    </TableCell>
                    <TableCell>{o.doctorName ?? "—"}</TableCell>
                    <TableCell className="text-right font-medium tabular-nums">{charged ? formatRupees(o.rate) : "—"}</TableCell>
                    <TableCell>
                      <div className="flex justify-end gap-1">
                        {rights.collect && o.status === "ORDERED" && (
                          <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => run(() => unwrapAction(collectInvestigationAction(o.id, {})), "Couldn't bill the test")}>
                            Bill
                          </Button>
                        )}
                        {rights.cancel && (o.status === "ORDERED" || o.status === "COLLECTED") && (
                          <Button type="button" variant="ghost" size="icon-sm" className="text-destructive hover:text-destructive" aria-label={`Cancel ${o.procedureName}`} title="Cancel" onClick={() => setCancelling(o)}>
                            <X />
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      {cancelling && (
        <ReasonDialog
          title="Cancel this investigation?"
          description={`${cancelling.procedureName}. It stays on the record and is no longer charged.`}
          submitLabel="Cancel investigation"
          destructive
          onSubmit={(reason) => unwrapAction(cancelInvestigationAction(cancelling.id, { reason }))}
          onClose={() => setCancelling(null)}
        />
      )}
    </div>
  );
}
