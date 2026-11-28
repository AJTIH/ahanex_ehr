"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CalendarX, Plus, PowerOff } from "lucide-react";
import { toast } from "sonner";
import { unwrapAction } from "@/lib/action-result";
import { notifyError } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { SearchableSelect } from "@/components/common/searchable-select";
import { addDepartmentApproverAction, endDepartmentApproverAction, switchOffDepartmentApproverAction } from "../actions/department-actions";

const KIND = { HEAD: "Head", INCHARGE: "Incharge" };
const STATE = {
  IN_FORCE: { label: "In force", className: "border-transparent bg-chart-2/15 text-chart-2" },
  FUTURE: { label: "Starts later", className: "border-transparent bg-primary/15 text-primary" },
  ENDED: { label: "Ended", className: "border-transparent bg-muted text-muted-foreground" },
  OFF: { label: "Switched off", className: "border-transparent bg-muted text-muted-foreground" },
};

// Settings -> Organisation -> Departments -> a department -> "Approvers" (owner decision OQ14): who approves for this department
// as its HEAD and its INCHARGE(s), with dates. A row is a named person, or "the head of another department" (Billing's head = the
// Accounts head, and it follows any change of the Accounts head). Other modules (HR, leave) read these rows. Rows are ended or switched off, never deleted.
//   view   departmentApproverService.list()
export function DepartmentApproversPanel({ view }) {
  const { department, rows, canManage } = view;
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>Approvers</CardTitle>
          {canManage && <AddApproverDialog view={view} />}
        </div>
        <CardDescription>
          The people who answer for {department.name}: its head (one at a time) and its incharges (several allowed), with dates. Without a head row, the head set on the department above is used.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">No approvers set. The head set on the department above is used, if there is one.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Kind</TableHead>
                <TableHead>Who</TableHead>
                <TableHead>From</TableHead>
                <TableHead>To</TableHead>
                <TableHead>State</TableHead>
                <TableHead className="text-right">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell>{KIND[row.approver_kind]}</TableCell>
                  <TableCell className="text-sm">
                    {row.user_id ? row.user_name : `Head of ${row.source_department_name}`}
                    {row.note && <span className="block text-xs text-muted-foreground">{row.note}</span>}
                  </TableCell>
                  <TableCell className="text-sm">{row.effective_from}</TableCell>
                  <TableCell className="text-sm">{row.effective_to ?? "—"}</TableCell>
                  <TableCell>
                    <Badge variant="outline" className={STATE[row.state].className}>
                      {STATE[row.state].label}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right">
                    {canManage && row.state !== "OFF" && (
                      <div className="flex justify-end gap-1">
                        {row.state !== "ENDED" && <EndApproverDialog departmentId={department.id} row={row} today={view.today} />}
                        <SwitchOffButton departmentId={department.id} row={row} />
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

function useRun(successText, failText) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState(null);
  const run = (task, after) =>
    startTransition(async () => {
      setError(null);
      try {
        await task();
        toast.success(successText);
        after?.();
        router.refresh();
      } catch (failure) {
        const message = failure?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError(failText, message);
      }
    });
  return { pending, error, run, setError };
}

function AddApproverDialog({ view }) {
  const online = useOnlineStatus();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState("INCHARGE");
  const [target, setTarget] = useState(view.canChoosePeople ? "PERSON" : "DEPARTMENT");
  const [userId, setUserId] = useState("");
  const [sourceDepartmentId, setSourceDepartmentId] = useState("");
  const [effectiveFrom, setEffectiveFrom] = useState(view.today);
  const [effectiveTo, setEffectiveTo] = useState("");
  const [note, setNote] = useState("");
  const [fieldErrors, setFieldErrors] = useState({});
  const { pending, error, run } = useRun("Approver added", "Couldn't add the approver");

  // A fresh form every time the dialog is opened.
  function reset() {
    setKind("INCHARGE");
    setTarget(view.canChoosePeople ? "PERSON" : "DEPARTMENT");
    setUserId("");
    setSourceDepartmentId("");
    setEffectiveFrom(view.today);
    setEffectiveTo("");
    setNote("");
    setFieldErrors({});
  }

  function submit(event) {
    event.preventDefault();
    const next = {};
    if (target === "PERSON" && !userId) next.userId = "Choose the person.";
    if (target === "DEPARTMENT" && !sourceDepartmentId) next.sourceDepartmentId = "Choose the department whose head it is.";
    if (!effectiveFrom) next.effectiveFrom = "Choose the date it starts.";
    if (effectiveTo && effectiveTo < effectiveFrom) next.effectiveTo = "The end date cannot be before the start date.";
    setFieldErrors(next);
    if (Object.keys(next).length > 0) return;
    // "Acting incharge" is an INCHARGE row whose note starts with "Acting incharge" (no separate kind in the table).
    const sendKind = kind === "ACTING" ? "INCHARGE" : kind;
    const sendNote = kind === "ACTING" ? (note.trim() ? `Acting incharge - ${note.trim()}` : "Acting incharge") : note;
    run(() => unwrapAction(addDepartmentApproverAction(view.department.id, { kind: sendKind, target, userId, sourceDepartmentId, effectiveFrom, effectiveTo, note: sendNote })), () => {
      setOpen(false);
      reset();
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => {
      setOpen(next);
      if (!next) reset();
    }}>
      <DialogTrigger asChild>
        <Button type="button" size="sm">
          <Plus />
          Add an approver
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <SavingOverlay show={pending} />
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <DialogHeader>
            <DialogTitle>Add an approver</DialogTitle>
            <DialogDescription>For {view.department.name}. The row counts from its start date until its end date (empty = until ended).</DialogDescription>
          </DialogHeader>
          <Field className="gap-1">
            <FieldLabel htmlFor="dept-approver-kind">Kind</FieldLabel>
            <Select value={kind} onValueChange={setKind}>
              <SelectTrigger id="dept-approver-kind" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="INCHARGE">Incharge (several allowed)</SelectItem>
                <SelectItem value="ACTING">Acting incharge (while the head or incharge is away)</SelectItem>
                <SelectItem value="HEAD">Head (one at a time)</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <Field className="gap-1">
            <FieldLabel htmlFor="dept-approver-target">Who</FieldLabel>
            <Select value={target} onValueChange={setTarget}>
              <SelectTrigger id="dept-approver-target" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="PERSON" disabled={!view.canChoosePeople}>
                  A specific person
                </SelectItem>
                <SelectItem value="DEPARTMENT">The head of another department</SelectItem>
              </SelectContent>
            </Select>
            <FieldDescription>“The head of another department” follows that department: when its head changes, this changes too.</FieldDescription>
          </Field>
          {target === "PERSON" ? (
            <Field className="gap-1" data-invalid={Boolean(fieldErrors.userId)}>
              <FieldLabel htmlFor="dept-approver-user">Person</FieldLabel>
              <SearchableSelect id="dept-approver-user" value={userId} onValueChange={setUserId} options={view.people.map((p) => ({ value: String(p.id), label: `${p.name} (${p.employeeNo ? `${p.employeeNo} · ` : ""}${p.username})` }))} placeholder="Choose a person" aria-invalid={Boolean(fieldErrors.userId)} />
              {fieldErrors.userId && <FieldError errors={[{ message: fieldErrors.userId }]} />}
            </Field>
          ) : (
            <Field className="gap-1" data-invalid={Boolean(fieldErrors.sourceDepartmentId)}>
              <FieldLabel htmlFor="dept-approver-source">Department</FieldLabel>
              <SearchableSelect id="dept-approver-source" value={sourceDepartmentId} onValueChange={setSourceDepartmentId} options={view.departments.map((d) => ({ value: String(d.id), label: d.name }))} placeholder="Choose a department" aria-invalid={Boolean(fieldErrors.sourceDepartmentId)} />
              {fieldErrors.sourceDepartmentId && <FieldError errors={[{ message: fieldErrors.sourceDepartmentId }]} />}
            </Field>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field className="gap-1" data-invalid={Boolean(fieldErrors.effectiveFrom)}>
              <FieldLabel htmlFor="dept-approver-from">From</FieldLabel>
              <Input id="dept-approver-from" type="date" value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} aria-invalid={Boolean(fieldErrors.effectiveFrom)} />
              {fieldErrors.effectiveFrom && <FieldError errors={[{ message: fieldErrors.effectiveFrom }]} />}
            </Field>
            <Field className="gap-1" data-invalid={Boolean(fieldErrors.effectiveTo)}>
              <FieldLabel htmlFor="dept-approver-to">To (optional)</FieldLabel>
              <Input id="dept-approver-to" type="date" value={effectiveTo} onChange={(e) => setEffectiveTo(e.target.value)} aria-invalid={Boolean(fieldErrors.effectiveTo)} />
              {fieldErrors.effectiveTo && <FieldError errors={[{ message: fieldErrors.effectiveTo }]} />}
            </Field>
          </div>
          <Field className="gap-1">
            <FieldLabel htmlFor="dept-approver-note">Note (optional)</FieldLabel>
            <Textarea id="dept-approver-note" rows={2} maxLength={kind === "ACTING" ? 170 : 200} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending || !online}>
              Add
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function EndApproverDialog({ departmentId, row, today }) {
  const online = useOnlineStatus();
  const [open, setOpen] = useState(false);
  const [effectiveTo, setEffectiveTo] = useState(today < row.effective_from ? row.effective_from : today);
  const { pending, error, run } = useRun("Approver row ended", "Couldn't end the row");
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="ghost" size="sm" aria-label={`End ${row.user_name ?? row.source_department_name}`}>
          <CalendarX />
          End
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-sm">
        <SavingOverlay show={pending} />
        <DialogHeader>
          <DialogTitle>End this row</DialogTitle>
          <DialogDescription>The last day it counts. The row is kept in the history.</DialogDescription>
        </DialogHeader>
        <Field className="gap-1">
          <FieldLabel htmlFor={`end-${row.id}`}>Last day</FieldLabel>
          <Input id={`end-${row.id}`} type="date" min={row.effective_from} value={effectiveTo} onChange={(e) => setEffectiveTo(e.target.value)} />
        </Field>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button type="button" disabled={pending || !online || !effectiveTo} onClick={() => run(() => unwrapAction(endDepartmentApproverAction(departmentId, row.id, { effectiveTo })), () => setOpen(false))}>
            End
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SwitchOffButton({ departmentId, row }) {
  const online = useOnlineStatus();
  const { pending, run } = useRun("Approver row switched off", "Couldn't switch the row off");
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button type="button" variant="ghost" size="sm" disabled={pending || !online} aria-label={`Switch off ${row.user_name ?? row.source_department_name}`}>
          <PowerOff />
          Switch off
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Switch this row off?</AlertDialogTitle>
          <AlertDialogDescription>For a row entered by mistake: it then counts for no date at all. To stop it from a date, use End instead.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={() => run(() => unwrapAction(switchOffDepartmentApproverAction(departmentId, row.id)))}>Switch off</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
