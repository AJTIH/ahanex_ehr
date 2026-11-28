"use client";

import { useState, useTransition } from "react";
import { ListChecks } from "lucide-react";
import { entitlementRowSchema } from "@/features/leave-type/validations/leave-type-validation";
import { CREDIT_MODES, CREDIT_MODE_LABELS } from "@/features/leave-type/constants/leave-constants";
import { STAGE_LABELS } from "@/features/employment-category/constants/stages";
import { getLeaveEntitlementsAction, saveLeaveEntitlementsAction } from "@/features/leave-type/actions/leave-type-actions";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { SavingOverlay } from "@/components/common/saving-overlay";

const text = (value) => (value === null || value === undefined ? "" : String(value));
// A box the user left empty is "not entered" (undefined, so the schema says so), never 0. maxBalance is the exception: empty = no cap.
const numberOf = (value) => (String(value).trim() === "" ? undefined : Number(value));
const toForm = (row) => ({
  employmentCategoryId: row.employmentCategoryId,
  categoryName: row.categoryName,
  stage: row.stage,
  daysPerYear: text(row.daysPerYear),
  creditMode: row.creditMode,
  minServiceMonths: text(row.minServiceMonths),
  maxBalance: text(row.maxBalance),
  lapsesAtYearEnd: row.lapsesAtYearEnd,
  excludesEsi: row.excludesEsi,
  note: text(row.note),
});
const toPayload = (row) => ({
  employmentCategoryId: row.employmentCategoryId,
  daysPerYear: numberOf(row.daysPerYear),
  creditMode: row.creditMode,
  minServiceMonths: numberOf(row.minServiceMonths),
  maxBalance: String(row.maxBalance).trim() === "" ? null : Number(row.maxBalance),
  lapsesAtYearEnd: row.lapsesAtYearEnd,
  excludesEsi: row.excludesEsi,
  note: row.note,
});

// The "Entitlements" button of a leave type and its dialog: one block per active employment category, one Save for all of them.
// The stale-save token (updatedAt) comes with the data when the dialog opens; a refused (stale) save offers Reload.
export function LeaveEntitlementsDialog({ leaveType, canManage }) {
  const online = useOnlineStatus();
  const [open, setOpen] = useState(false);
  const [loading, startLoad] = useTransition();
  const [saving, startSave] = useTransition();
  const [rows, setRows] = useState(null);
  const [updatedAt, setUpdatedAt] = useState(null);
  const [error, setError] = useState(null);
  const [stale, setStale] = useState(false);

  function load() {
    setError(null);
    setStale(false);
    startLoad(async () => {
      try {
        const data = await unwrapAction(getLeaveEntitlementsAction(leaveType.id));
        setRows(data.rows.map(toForm));
        setUpdatedAt(data.updatedAt);
      } catch (loadError) {
        setError(loadError?.message ?? "Couldn't load the entitlements. Try again.");
      }
    });
  }

  function onOpenChange(next) {
    setOpen(next);
    if (next) load();
    else setRows(null);
  }

  const change = (index, patch) => setRows((current) => current.map((row, i) => (i === index ? { ...row, ...patch } : row)));

  function save() {
    setError(null);
    const payload = rows.map(toPayload);
    for (let i = 0; i < payload.length; i += 1) {
      const parsed = entitlementRowSchema.safeParse(payload[i]);
      if (!parsed.success) {
        setError(`${rows[i].categoryName}: ${parsed.error.issues[0].message}`);
        return;
      }
    }
    startSave(async () => {
      try {
        const result = await unwrapAction(saveLeaveEntitlementsAction(leaveType.id, { rows: payload, expectedUpdatedAt: updatedAt }));
        notifySaved({ entity: "entitlements", name: leaveType.name, isEdit: true });
        setUpdatedAt(result.updatedAt);
        setOpen(false);
        setRows(null);
      } catch (saveError) {
        const message = saveError?.message ?? "Something went wrong. Try again.";
        setError(message);
        setStale(/changed by someone else/i.test(message));
        notifyError("Couldn't save entitlements", message);
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" size="sm" aria-label={`Entitlements of ${leaveType.name}`}>
          <ListChecks />
          Entitlements
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <SavingOverlay show={saving} />
        <DialogHeader>
          <DialogTitle>Entitlements — {leaveType.name}</DialogTitle>
          <DialogDescription>
            The days each kind of employee gets. A category with nothing filled in (0 days, credit &quot;None&quot;, no note, no maximum, no minimum service, nothing ticked) has no rule and is not stored.
          </DialogDescription>
        </DialogHeader>

        {loading && !rows && <p role="status" className="text-sm text-muted-foreground">Loading...</p>}
        {rows && rows.length === 0 && <p className="text-sm text-muted-foreground">There are no active employment categories.</p>}
        {rows && (
          <div className="flex flex-col gap-3">
            {rows.map((row, index) => {
              const id = `ent-${row.employmentCategoryId}`;
              return (
                <fieldset key={row.employmentCategoryId} className="grid gap-x-3 gap-y-2 rounded-lg border p-3 sm:grid-cols-4" disabled={!canManage}>
                  <legend className="px-1 text-sm font-medium">
                    {row.categoryName} <span className="text-xs font-normal text-muted-foreground">({STAGE_LABELS[row.stage] ?? row.stage})</span>
                  </legend>
                  <Field className="gap-1">
                    <FieldLabel htmlFor={`${id}-days`} className="text-xs">Days per year</FieldLabel>
                    <Input id={`${id}-days`} type="number" inputMode="decimal" step="0.1" min="0" max="366" value={row.daysPerYear} onChange={(e) => change(index, { daysPerYear: e.target.value })} />
                  </Field>
                  <Field className="gap-1 sm:col-span-3">
                    <FieldLabel htmlFor={`${id}-mode`} className="text-xs">Credit mode</FieldLabel>
                    <Select value={row.creditMode} onValueChange={(value) => change(index, { creditMode: value })} disabled={!canManage}>
                      <SelectTrigger id={`${id}-mode`} className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {CREDIT_MODES.map((mode) => (
                          <SelectItem key={mode} value={mode}>{CREDIT_MODE_LABELS[mode]}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                  <Field className="gap-1">
                    <FieldLabel htmlFor={`${id}-service`} className="text-xs">Minimum service (months)</FieldLabel>
                    <Input id={`${id}-service`} type="number" inputMode="numeric" min="0" max="600" value={row.minServiceMonths} onChange={(e) => change(index, { minServiceMonths: e.target.value })} />
                  </Field>
                  <Field className="gap-1">
                    <FieldLabel htmlFor={`${id}-max`} className="text-xs">Maximum balance</FieldLabel>
                    <Input id={`${id}-max`} type="number" inputMode="decimal" step="0.1" min="0" max="366" value={row.maxBalance} onChange={(e) => change(index, { maxBalance: e.target.value })} />
                    <FieldDescription className="text-xs">Empty = no cap.</FieldDescription>
                  </Field>
                  <Field orientation="horizontal" className="items-center gap-2 self-end pb-2">
                    <Checkbox id={`${id}-lapse`} checked={row.lapsesAtYearEnd} onCheckedChange={(checked) => change(index, { lapsesAtYearEnd: checked === true })} disabled={!canManage} />
                    <FieldLabel htmlFor={`${id}-lapse`} className="text-xs font-normal">Lapses at year end</FieldLabel>
                  </Field>
                  <Field orientation="horizontal" className="items-center gap-2 self-end pb-2">
                    <Checkbox id={`${id}-esi`} checked={row.excludesEsi} onCheckedChange={(checked) => change(index, { excludesEsi: checked === true })} disabled={!canManage} />
                    <FieldLabel htmlFor={`${id}-esi`} className="text-xs font-normal">Excludes ESI</FieldLabel>
                  </Field>
                  <Field className="gap-1 sm:col-span-4">
                    <FieldLabel htmlFor={`${id}-note`} className="text-xs">Note</FieldLabel>
                    <Input id={`${id}-note`} maxLength={200} value={row.note} onChange={(e) => change(index, { note: e.target.value })} />
                  </Field>
                </fieldset>
              );
            })}
          </div>
        )}

        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {!online && (
          <p role="status" className="text-sm text-muted-foreground">
            You&apos;re offline — this action requires a connection.
          </p>
        )}
        <DialogFooter>
          {stale && (
            <Button type="button" variant="outline" onClick={load} disabled={loading}>
              Reload
            </Button>
          )}
          {canManage && (
            <Button type="button" onClick={save} disabled={saving || loading || !rows || !online}>
              {saving ? "Saving..." : "Save entitlements"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
