"use client";

import { useState, useTransition } from "react";
import { Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { unwrapAction } from "@/lib/action-result";
import { toast } from "sonner";
import { notifyError } from "@/lib/notify";
import { addDays, campusToday } from "@/features/employee/rules/termRules";
import { STAGE_LABELS } from "@/features/employment-category/constants/stages";
import { issueNextTermAction, scheduleNextTermAction } from "../actions/employee-actions";

const ACTION_LABELS = { RENEW: "Renew for another term", CONVERT: "Convert to permanent", CLOSE: "Close the contract" };

// "Send for approval" (or "Approve and issue next term" when approval is not required) for one employee: renew for another term, convert to permanent,
// or close the contract. `employee` is a row of employeeService.listRenewals(); `categories` are the active categories ({ id, name, stage }).
// `approvalRequired` is the "Approval required" switch of Contract renewal: ON = the choice is sent to the workflow (the server refuses with "No workflow
// created" when there is none); OFF = it is done at once. `autoRenewEnabled` is the HR policy switch: only then, with approval not required, and only
// for a start date after today, may it be saved to run by itself on the start date. The server repeats every check.
// `triggerLabel` replaces the text of the button that opens it (the employee screen says "Send for approval - contract renewal").
export function IssueTermDialog({ employee, categories, autoRenewEnabled = false, approvalRequired = false, triggerLabel = null }) {
  const options = employee.nextOptions;
  const actions = [options.renew && "RENEW", options.convert && "CONVERT", options.close && "CLOSE"].filter(Boolean);
  const [open, setOpen] = useState(false);
  const [action, setAction] = useState(actions[0] ?? "");
  const [categoryId, setCategoryId] = useState("");
  const [termStart, setTermStart] = useState(employee.term_end ? addDays(employee.term_end, 1) : "");
  const [onStartDate, setOnStartDate] = useState(false);
  const [error, setError] = useState(null);
  const [pending, startTransition] = useTransition();

  const targetStage = action === "RENEW" ? options.renew : action === "CONVERT" ? options.convert : null;
  const choices = categories.filter((category) => category.stage === targetStage);

  const closing = action === "CLOSE";
  const canSchedule = !approvalRequired && !closing && autoRenewEnabled && /^\d{4}-\d{2}-\d{2}$/.test(termStart) && termStart > campusToday(); // both are YYYY-MM-DD days
  const scheduling = canSchedule && onStartDate;

  function pickAction(value) {
    setAction(value);
    setCategoryId("");
    setError(null);
  }

  function submit(event) {
    event.preventDefault();
    setError(null);
    if (!action) return setError("Choose renew, convert or close.");
    if (!closing && !categoryId) return setError("Choose an employment category.");
    if (!closing && !termStart) return setError("Enter the date the next term starts.");
    startTransition(async () => {
      try {
        const data = closing ? { action } : { action, categoryId: Number(categoryId), termStart };
        const result = await unwrapAction(scheduling ? scheduleNextTermAction(employee.id, data) : issueNextTermAction(employee.id, data));
        if (result?.pendingApproval) toast.success(`Sent for approval (request ${result.requestNo}). It is done when the last stage approves.`);
        else if (closing) toast.success(`The contract of ${employee.full_name} is closed.`);
        setOpen(false); // the page refreshes: this term is closed and the new Emp No is shown
      } catch (caught) {
        const message = caught?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError(scheduling ? "Couldn't schedule the next term" : approvalRequired ? "Couldn't send for approval" : closing ? "Couldn't close the contract" : "Couldn't issue the next term", message);
      }
    });
  }

  if (actions.length === 0) return <span className="text-xs text-muted-foreground">Ends on its end date</span>;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        {approvalRequired ? (
          // The same button as "Send for approval" on the Probation confirmation screen: the main color, with the send icon.
          <Button type="button" size="sm">
            <Send />
            {triggerLabel ?? "Send for approval"}
          </Button>
        ) : (
          <Button type="button" size="sm" variant="outline">{triggerLabel ?? "Approve and issue next term"}</Button>
        )}
      </DialogTrigger>
      <DialogContent>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{approvalRequired ? `Send ${employee.full_name} for approval` : `Next term for ${employee.full_name}`}</DialogTitle>
            <DialogDescription>
              Emp No {employee.employee_no} ({STAGE_LABELS[employee.stage]}) ends on {employee.term_end}.{" "}
              {approvalRequired
                ? "Choose what you recommend: it goes to the approval workflow and is done when the last stage approves."
                : "Approving closes it and issues a new Emp No, or ends the contract. Without approval the term simply ends on its end date."}
            </DialogDescription>
          </DialogHeader>
          <Field className="gap-1">
            <FieldLabel htmlFor="issue-action" className="text-xs">{approvalRequired ? "What to approve" : "What was approved"}</FieldLabel>
            <Select value={action} onValueChange={pickAction}>
              <SelectTrigger id="issue-action" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {actions.map((value) => (
                  <SelectItem key={value} value={value}>{ACTION_LABELS[value]}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          {closing && (
            <p className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs">
              The contract ends on <span className="font-semibold">{employee.term_end}</span>. The term is closed and the employee is marked as having left (contract completed). There is no next term.
            </p>
          )}
          {!closing && (
          <Field className="gap-1">
            <FieldLabel htmlFor="issue-category" className="text-xs">Employment category</FieldLabel>
            <Select value={categoryId || undefined} onValueChange={setCategoryId}>
              <SelectTrigger id="issue-category" className="w-full">
                <SelectValue placeholder="Choose a category" />
              </SelectTrigger>
              <SelectContent>
                {choices.map((category) => (
                  <SelectItem key={category.id} value={String(category.id)}>{category.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          )}
          {!closing && (
          <Field className="gap-1">
            <FieldLabel htmlFor="issue-start" className="text-xs">Next term starts on</FieldLabel>
            <Input id="issue-start" type="date" value={termStart} onChange={(event) => setTermStart(event.target.value)} />
            <FieldDescription className="text-xs">Normally the day after this term ends, so there is no gap.</FieldDescription>
          </Field>
          )}
          {canSchedule && (
            <Field orientation="horizontal" className="items-start gap-2">
              <Checkbox id="issue-on-start" checked={onStartDate} onCheckedChange={(value) => setOnStartDate(value === true)} />
              <div className="flex flex-col gap-0.5">
                <FieldLabel htmlFor="issue-on-start" className="text-sm">Do it on the start date automatically</FieldLabel>
                <FieldDescription className="text-xs">The approval is saved now; the system closes this term and starts the next one on that day. You can cancel it until then.</FieldDescription>
              </div>
            </Field>
          )}
          {error && <FieldError className="text-xs" errors={[{ message: error }]} />}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" variant={closing && !approvalRequired ? "destructive" : "default"} disabled={pending}>
              {approvalRequired && !pending && <Send />}
              {pending ? "Saving..." : approvalRequired ? "Send for approval" : scheduling ? "Approve and schedule" : closing ? "Close the contract" : "Approve and issue"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
