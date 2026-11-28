"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CalendarPlus } from "lucide-react";
import { previewLeaveAction, submitLeaveAction } from "@/features/leave-application/actions/leave-application-actions";
import { SESSION_LABELS } from "@/features/leave-application/constants/leave-application-constants";
import { unwrapAction } from "@/lib/action-result";
import { notifyError } from "@/lib/notify";
import { toast } from "sonner";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";

const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const DEBOUNCE_MS = 400;

const dayText = (day) => {
  if (day.kind === "HOLIDAY") return `Holiday${day.holidayName ? ` - ${day.holidayName}` : ""}`;
  if (day.kind === "WEEKLY_OFF") return "Weekly off";
  if (day.kind === "OFF") return "Day off";
  const base = day.kind === "HALF_LEAVE" ? "Half day" : "Leave";
  return `${base}${day.leaveTypeCode ? ` (${day.leaveTypeCode})` : ""}${day.unrostered ? " - not rostered, counted" : ""}`;
};

// The "Apply for leave" sheet of My leave. Every valid change asks the server what would happen (days counted, holidays and days off skipped, casual leave
// counted as annual, the balance after, the approval steps) and shows it BEFORE anything is sent; Send is enabled only when the server found no error. The
// server checks everything again when the application is sent. `types` = [{ leaveTypeId, code, name, halfDayAllowed }]; `today` is the campus day.
//
// HR applying on behalf of someone: pass `employee` ({ employmentId, empNo, fullName }); the preview and the send then name that employment (the server checks that
// HR may apply for them). `defaultFrom` pre-fills the first day. A parent that opens the sheet itself passes `open` / `onOpenChange` and `hideTrigger`.
export function LeaveApplySheet({ types, today, employee = null, defaultFrom = "", open: openProp, onOpenChange: onOpenChangeProp, hideTrigger = false }) {
  const router = useRouter();
  const online = useOnlineStatus();
  const [openState, setOpenState] = useState(false);
  const open = openProp ?? openState;
  const [pending, startTransition] = useTransition();
  const blank = { leaveTypeId: "", from: defaultFrom, to: defaultFrom, session: "FULL", reason: "", sanctionNote: "" };
  const [form, setForm] = useState(blank);
  const [preview, setPreview] = useState({ key: null, data: null, error: null });
  const ticket = useRef(0);

  const set = (patch) => setForm((current) => ({ ...current, ...patch }));
  const type = types.find((t) => String(t.leaveTypeId) === form.leaveTypeId);
  const oneDay = ISO.test(form.from) && form.from === form.to;
  const showSession = oneDay && type?.halfDayAllowed;
  const past = ISO.test(form.from) && form.from < today;
  const ready = Boolean(form.leaveTypeId) && ISO.test(form.from) && ISO.test(form.to) && form.to >= form.from;

  const session = showSession ? form.session : "FULL";
  const payload = {
    ...(employee ? { employmentId: employee.employmentId } : {}),
    leaveTypeId: form.leaveTypeId,
    from: form.from,
    to: form.to,
    session,
    reason: form.reason.trim() || "Leave",
    sanctionNote: past ? form.sanctionNote.trim() : "",
  };
  const key = JSON.stringify([payload.employmentId ?? null, payload.leaveTypeId, payload.from, payload.to, payload.session, payload.sanctionNote, past]);

  useEffect(() => {
    if (!open || !ready) return undefined;
    const mine = ++ticket.current;
    const handle = setTimeout(async () => {
      try {
        const data = await unwrapAction(previewLeaveAction(payload));
        if (mine === ticket.current) setPreview({ key, data, error: null });
      } catch (error) {
        if (mine === ticket.current) setPreview({ key, data: null, error: error?.message ?? "The leave could not be checked." });
      }
    }, DEBOUNCE_MS);
    return () => clearTimeout(handle);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` is the stable summary of `payload`
  }, [open, ready, key]);

  function onOpenChange(next) {
    setOpenState(next);
    onOpenChangeProp?.(next);
    if (!next) {
      setForm(blank);
      setPreview({ key: null, data: null, error: null });
    }
  }

  const fresh = ready && preview.key === key; // the preview on screen was made for exactly these inputs
  const loading = ready && !fresh;
  const data = fresh ? preview.data : null;
  const reasonOk = form.reason.trim().length >= 3;
  const canSend = Boolean(data) && data.errors.length === 0 && reasonOk && online && !pending;

  function send() {
    startTransition(async () => {
      try {
        const sent = await unwrapAction(submitLeaveAction({ ...payload, reason: form.reason.trim() }));
        toast.success(`Leave application ${sent.applicationNo} sent for approval`);
        onOpenChange(false);
        router.refresh();
      } catch (error) {
        notifyError("Couldn't send the leave application", error?.message ?? "Something went wrong. Try again.");
      }
    });
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      {!hideTrigger && openProp === undefined && (
        <SheetTrigger asChild>
          <Button type="button"><CalendarPlus />Apply for leave</Button>
        </SheetTrigger>
      )}
      <SheetContent className="w-full gap-0 overflow-y-auto sm:max-w-xl">
        <SheetHeader>
          <SheetTitle>{employee ? `Apply for leave for Emp No ${employee.empNo}` : "Apply for leave"}</SheetTitle>
          <SheetDescription>
            {employee
              ? `${employee.fullName}. You are applying on their behalf: they will see it under My leave, and it goes through the same approval. You see what will be counted and who will approve it before you send.`
              : "Choose the leave and the dates. You see what will be counted and who will approve it before you send."}
          </SheetDescription>
        </SheetHeader>
        <div className="flex flex-col gap-4 px-4 pb-4">
          <Field className="gap-1">
            <FieldLabel htmlFor="leave-type" className={`text-xs ${REQUIRED}`}>Leave type</FieldLabel>
            <Select value={form.leaveTypeId || undefined} onValueChange={(value) => set({ leaveTypeId: value })}>
              <SelectTrigger id="leave-type" className="w-full"><SelectValue placeholder="Choose a leave type" /></SelectTrigger>
              <SelectContent>
                {types.map((t) => (
                  <SelectItem key={t.leaveTypeId} value={String(t.leaveTypeId)}>{t.code} - {t.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field className="gap-1">
              <FieldLabel htmlFor="leave-from" className={`text-xs ${REQUIRED}`}>From</FieldLabel>
              <Input id="leave-from" type="date" value={form.from} onChange={(e) => set({ from: e.target.value, to: form.to && form.to >= e.target.value ? form.to : e.target.value })} />
            </Field>
            <Field className="gap-1">
              <FieldLabel htmlFor="leave-to" className={`text-xs ${REQUIRED}`}>To</FieldLabel>
              <Input id="leave-to" type="date" value={form.to} min={form.from || undefined} onChange={(e) => set({ to: e.target.value })} />
            </Field>
          </div>
          {showSession && (
            <Field className="gap-1">
              <FieldLabel htmlFor="leave-session" className="text-xs">Full day or half day</FieldLabel>
              <Select value={form.session} onValueChange={(value) => set({ session: value })}>
                <SelectTrigger id="leave-session" className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Object.entries(SESSION_LABELS).map(([value, label]) => (
                    <SelectItem key={value} value={value}>{label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          )}
          <Field className="gap-1">
            <FieldLabel htmlFor="leave-reason" className={`text-xs ${REQUIRED}`}>Reason</FieldLabel>
            <Textarea id="leave-reason" rows={3} maxLength={500} value={form.reason} onChange={(e) => set({ reason: e.target.value })} />
          </Field>
          {past && (
            <Field className="gap-1">
              <FieldLabel htmlFor="leave-sanction" className={`text-xs ${REQUIRED}`}>Who sanctioned it by phone, and when</FieldLabel>
              <Input id="leave-sanction" maxLength={200} value={form.sanctionNote} onChange={(e) => set({ sanctionNote: e.target.value })} placeholder="For example: Sr. Mary, on the day itself" />
              <FieldDescription className="text-xs">This leave starts before today, so it is a provisional leave that HR will check.</FieldDescription>
            </Field>
          )}

          <section aria-live="polite" className="flex flex-col gap-3 rounded-lg border bg-muted/30 p-3">
            <h3 className="text-sm font-semibold">What will happen</h3>
            {!ready && <p className="text-sm text-muted-foreground">Choose the leave type and the dates.</p>}
            {loading && <p className="text-sm text-muted-foreground">Checking…</p>}
            {fresh && preview.error && <p role="alert" className="text-sm text-destructive">{preview.error}</p>}
            {data && (
              <>
                {data.errors.length > 0 && (
                  <Alert variant="destructive">
                    <AlertTitle>This leave cannot be sent yet</AlertTitle>
                    <AlertDescription><ul className="list-disc pl-5">{data.errors.map((m) => <li key={m}>{m}</li>)}</ul></AlertDescription>
                  </Alert>
                )}
                <p className="text-sm">
                  <span className="font-medium tabular-nums">{data.leaveDays}</span> day{data.leaveDays === "1.0" ? "" : "s"} of leave
                  {data.conversion && <> - {data.conversion.days} day{data.conversion.days === "1.0" ? "" : "s"} of {data.conversion.from} count as {data.conversion.to} because annual leave is available</>}.
                </p>
                <div className="max-h-48 overflow-auto rounded-md border bg-background">
                  <Table>
                    <TableHeader>
                      <TableRow><TableHead>Date</TableHead><TableHead>Counted as</TableHead><TableHead className="text-right">Days</TableHead></TableRow>
                    </TableHeader>
                    <TableBody>
                      {data.days.map((d) => (
                        <TableRow key={d.date}><TableCell className="tabular-nums">{d.date}</TableCell><TableCell>{dayText(d)}</TableCell><TableCell className="text-right tabular-nums">{d.days}</TableCell></TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
                {data.balanceAfter.length > 0 && (
                  <ul className="text-sm">
                    {data.balanceAfter.map((b) => (
                      <li key={b.code}>{b.code} balance: <span className="tabular-nums">{b.before}</span> to <span className="font-medium tabular-nums">{b.after}</span> days</li>
                    ))}
                  </ul>
                )}
                {data.steps.length > 0 && (
                  <p className="text-sm">Approval: {data.steps.map((s) => s.name).join(" → ")}{data.steps.some((s) => s.skippable) && ". A step is skipped when nobody else can decide it (for example when you are the head)"}.</p>
                )}
                {data.flags.length > 0 && <div className="flex flex-wrap gap-1.5">{data.flags.map((f) => <Badge key={f.code} variant="secondary">{f.label}</Badge>)}</div>}
                {data.warnings.length > 0 && (
                  <Alert>
                    <AlertTitle>Please note</AlertTitle>
                    <AlertDescription><ul className="list-disc pl-5">{data.warnings.map((m) => <li key={m}>{m}</li>)}</ul></AlertDescription>
                  </Alert>
                )}
              </>
            )}
          </section>
        </div>
        <SheetFooter className="flex-row justify-end gap-2">
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Close</Button>
          <Button type="button" onClick={send} disabled={!canSend}>{pending ? "Sending…" : "Send for approval"}</Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
