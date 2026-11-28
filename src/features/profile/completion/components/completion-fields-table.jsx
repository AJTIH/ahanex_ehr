"use client";

import { useState, useTransition } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { setCompletionFieldAction, setDueDaysAction } from "../actions/completion-actions";

const SECTION_LABELS = { PERSONAL: "Personal", CONTACT: "Contact and address", LANGUAGES: "Languages", REGISTRATIONS: "Registrations" };
const LEVELS = { 0: "Not required", 1: "Level 1 (mandatory)", 2: "Level 2 (full profile)" };

// fields: completionFieldService.list(); dueDays: { level1, level2 }. Each field is not required, a Level 1 field (HR staff verify when all
// are filled) or a Level 2 field (the HR Manager verifies when Level 1 and Level 2 fields are all filled). The due days count from the joining date.
export function CompletionFieldsTable({ fields, dueDays = { level1: 7, level2: 30, fromDate: null }, readOnly = false }) {
  const [rows, setRows] = useState(fields);
  const [days, setDays] = useState({ level1: String(dueDays.level1), level2: String(dueDays.level2), fromDate: dueDays.fromDate ?? "" });
  const [pending, startTransition] = useTransition();

  function setLevel(field, level) {
    startTransition(async () => {
      try {
        await unwrapAction(setCompletionFieldAction({ fieldCode: field.fieldCode, level }));
        setRows((current) => current.map((row) => (row.fieldCode === field.fieldCode ? { ...row, level, counts: level > 0 } : row)));
        notifySaved({ entity: "profile completion", name: field.label, isEdit: true });
      } catch (error) {
        notifyError("Couldn't save the change", error?.message ?? "Something went wrong. Try again.");
      }
    });
  }

  function saveDays(event) {
    event.preventDefault();
    startTransition(async () => {
      try {
        await unwrapAction(setDueDaysAction({ level1: days.level1, level2: days.level2, fromDate: days.fromDate }));
        notifySaved({ entity: "verification due days", name: "Profile completion", isEdit: true });
      } catch (error) {
        notifyError("Couldn't save the due days", error?.message ?? "Something went wrong. Try again.");
      }
    });
  }

  return (
    <div className="flex flex-col gap-6">
      <form onSubmit={saveDays} className="flex flex-wrap items-end gap-4 rounded-md border p-4">
        <Field className="w-48 gap-1.5">
          <FieldLabel htmlFor="due-level1">Level 1 due (days after joining)</FieldLabel>
          <Input id="due-level1" type="number" min={1} max={365} value={days.level1} onChange={(e) => setDays((d) => ({ ...d, level1: e.target.value }))} disabled={readOnly} />
        </Field>
        <Field className="w-48 gap-1.5">
          <FieldLabel htmlFor="due-level2">Level 2 due (days after joining)</FieldLabel>
          <Input id="due-level2" type="number" min={1} max={365} value={days.level2} onChange={(e) => setDays((d) => ({ ...d, level2: e.target.value }))} disabled={readOnly} />
        </Field>
        <Field className="w-56 gap-1.5">
          <FieldLabel htmlFor="due-from">Due dates apply to staff joined from</FieldLabel>
          <Input id="due-from" type="date" value={days.fromDate} onChange={(e) => setDays((d) => ({ ...d, fromDate: e.target.value }))} disabled={readOnly} />
        </Field>
        {!readOnly && (
          <Button type="submit" disabled={pending}>
            Save due days
          </Button>
        )}
        <FieldDescription className="basis-full text-xs">An employee who joined on or after the date above, and whose level is still not verified after this many days from joining, shows as Overdue on Profile verification. Staff who joined earlier have no due date. Leave the date empty to apply it to everyone.</FieldDescription>
      </form>

      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Profile field</TableHead>
            <TableHead>Section</TableHead>
            <TableHead className="w-56 text-right">Required for</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((field) => (
            <TableRow key={field.fieldCode}>
              <TableCell className="font-medium">
                {field.label}
                {field.doctorOnly && (
                  <Badge variant="secondary" className="ml-2">
                    Doctors only
                  </Badge>
                )}
              </TableCell>
              <TableCell className="text-muted-foreground">{SECTION_LABELS[field.section] ?? field.section}</TableCell>
              <TableCell className="text-right">
                <Select value={String(field.level ?? 0)} onValueChange={(value) => setLevel(field, Number(value))} disabled={readOnly || pending}>
                  <SelectTrigger size="sm" className="ml-auto w-52" aria-label={`${field.label} required for`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(LEVELS).map(([value, label]) => (
                      <SelectItem key={value} value={value}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
