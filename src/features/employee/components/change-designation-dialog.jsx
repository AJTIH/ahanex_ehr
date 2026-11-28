"use client";

import { useState, useTransition } from "react";
import { Award } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { unwrapAction } from "@/lib/action-result";
import { notifyError } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { addDays, campusToday } from "@/features/employee/rules/termRules";
import { changeDesignationAction } from "../actions/employee-actions";

// "Change designation" for one employee: the new designation and the day it takes effect. `employee` is a row of employeeService.list();
// `designations` are the active designations of the campus ({ id, name, organizationId }); only those of the employee's organization are offered,
// without the current one. The organization, department and both numbers stay. The server repeats every check.
export function ChangeDesignationDialog({ employee, designations }) {
  const online = useOnlineStatus();
  const choices = designations.filter((g) => g.organizationId === Number(employee.organization_id) && g.id !== Number(employee.designation_id));
  // The day the current assignment began is the earliest the change may be dated after; today is the usual day, never earlier than the day after that.
  const earliest = employee.effective_from ? addDays(employee.effective_from, 1) : "";
  const proposed = earliest && earliest > campusToday() ? earliest : campusToday();
  const [open, setOpen] = useState(false);
  const [designationId, setDesignationId] = useState("");
  const [effectiveFrom, setEffectiveFrom] = useState(proposed);
  const [error, setError] = useState(null);
  const [pending, startTransition] = useTransition();

  function submit(event) {
    event.preventDefault();
    setError(null);
    if (!designationId) return setError("Choose the new designation.");
    if (!effectiveFrom) return setError("Enter the date the new designation takes effect.");
    startTransition(async () => {
      try {
        await unwrapAction(changeDesignationAction(employee.id, { designationId: Number(designationId), effectiveFrom }));
        toast.success(`The designation of ${employee.full_name} is changed.`);
        setOpen(false); // the page refreshes and shows the new designation
        setDesignationId("");
      } catch (caught) {
        const message = caught?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError("Couldn't change the designation", message);
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="outline">
          <Award />
          Change designation
        </Button>
      </DialogTrigger>
      <DialogContent>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>Change designation of {employee.full_name}</DialogTitle>
            <DialogDescription>
              Emp No {employee.employee_no} is now {employee.designation_name ?? "—"} in {employee.department_name ?? "—"}
              {employee.effective_from ? `, since ${employee.effective_from}` : ""}. The department and the numbers stay; the old designation is kept in the history.
            </DialogDescription>
          </DialogHeader>
          <Field className="gap-1">
            <FieldLabel htmlFor="designation-new" className="text-xs">New designation</FieldLabel>
            <Select value={designationId || undefined} onValueChange={setDesignationId}>
              <SelectTrigger id="designation-new" className="w-full">
                <SelectValue placeholder={choices.length ? "Choose a designation" : "No other designation in this organization"} />
              </SelectTrigger>
              <SelectContent>
                {choices.map((g) => (
                  <SelectItem key={g.id} value={String(g.id)}>{g.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field className="gap-1">
            <FieldLabel htmlFor="designation-from" className="text-xs">Takes effect on</FieldLabel>
            <Input id="designation-from" type="date" value={effectiveFrom} min={earliest || undefined} onChange={(event) => setEffectiveFrom(event.target.value)} />
            <FieldDescription className="text-xs">Must be after {employee.effective_from ?? "the day the current assignment started"}.</FieldDescription>
          </Field>
          {!online && <p className="text-xs text-muted-foreground">You are offline. Changing a designation needs a connection.</p>}
          {error && <FieldError className="text-xs" errors={[{ message: error }]} />}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={pending || !online}>{pending ? "Saving..." : "Change designation"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
