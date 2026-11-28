"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Clock } from "lucide-react";
import { previewOneHourAction, submitOneHourAction } from "@/features/attendance-request/actions/attendance-request-actions";
import { unwrapAction } from "@/lib/action-result";
import { notifyError } from "@/lib/notify";
import { toast } from "sonner";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";

const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const DEBOUNCE_MS = 400;
const dmy = (iso) => `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}`;

// The "One-hour request" sheet: leave the last hour of a working day early. Every valid change asks the server what would happen (the permitted hour of that day's
// shift, which permission of the year and the month this would be, who approves it) and shows it BEFORE anything is sent; Send is enabled only when the server found no
// error. The server checks everything again when the request is sent. `defaultDate` pre-fills the day; a parent that opens the sheet itself passes `open` / `onOpenChange`.
export function OneHourSheet({ defaultDate = "", open: openProp, onOpenChange: onOpenChangeProp, hideTrigger = false }) {
  const router = useRouter();
  const online = useOnlineStatus();
  const [openState, setOpenState] = useState(false);
  const open = openProp ?? openState;
  const [pending, startTransition] = useTransition();
  const blank = { date: defaultDate, reason: "" };
  const [form, setForm] = useState(blank);
  const [preview, setPreview] = useState({ key: null, data: null, error: null });
  const ticket = useRef(0);

  const ready = ISO.test(form.date);
  const payload = { date: form.date, reason: form.reason.trim() || "Request" };
  const key = JSON.stringify([payload.date]);

  useEffect(() => {
    if (!open || !ready) return undefined;
    const mine = ++ticket.current;
    const handle = setTimeout(async () => {
      try {
        const data = await unwrapAction(previewOneHourAction(payload));
        if (mine === ticket.current) setPreview({ key, data, error: null });
      } catch (error) {
        if (mine === ticket.current) setPreview({ key, data: null, error: error?.message ?? "The request could not be checked." });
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

  const fresh = ready && preview.key === key;
  const loading = ready && !fresh;
  const data = fresh ? preview.data : null;
  const reasonOk = form.reason.trim().length >= 3;
  const canSend = Boolean(data) && data.errors.length === 0 && reasonOk && online && !pending;

  function send() {
    startTransition(async () => {
      try {
        const sent = await unwrapAction(submitOneHourAction({ ...payload, reason: form.reason.trim() }));
        toast.success(`One-hour request ${sent.requestNo} sent for approval`);
        onOpenChange(false);
        router.refresh();
      } catch (error) {
        notifyError("Couldn't send the request", error?.message ?? "Something went wrong. Try again.");
      }
    });
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      {!hideTrigger && openProp === undefined && (
        <SheetTrigger asChild>
          <Button type="button" variant="outline">
            <Clock />One-hour request
          </Button>
        </SheetTrigger>
      )}
      <SheetContent className="w-full gap-0 overflow-y-auto sm:max-w-xl">
        <SheetHeader>
          <SheetTitle>One-hour request</SheetTitle>
          <SheetDescription>Ask to leave one hour early on a working day. It needs approval before the day, and only takes effect if you have punched in that day.</SheetDescription>
        </SheetHeader>
        <div className="flex flex-col gap-4 px-4 pb-4">
          <Field className="gap-1">
            <FieldLabel htmlFor="oh-date" className={`text-xs ${REQUIRED}`}>Working day</FieldLabel>
            <Input id="oh-date" type="date" value={form.date} onChange={(e) => setForm((current) => ({ ...current, date: e.target.value }))} />
          </Field>
          <Field className="gap-1">
            <FieldLabel htmlFor="oh-reason" className={`text-xs ${REQUIRED}`}>Reason</FieldLabel>
            <Textarea id="oh-reason" rows={3} maxLength={500} value={form.reason} onChange={(e) => setForm((current) => ({ ...current, reason: e.target.value }))} />
          </Field>

          <section aria-live="polite" className="flex flex-col gap-3 rounded-lg border bg-muted/30 p-3">
            <h3 className="text-sm font-semibold">What will happen</h3>
            {!ready && <p className="text-sm text-muted-foreground">Choose the working day.</p>}
            {loading && <p className="text-sm text-muted-foreground">Checking…</p>}
            {fresh && preview.error && <p role="alert" className="text-sm text-destructive">{preview.error}</p>}
            {data && (
              <>
                {data.errors.length > 0 && (
                  <Alert variant="destructive">
                    <AlertTitle>This request cannot be sent yet</AlertTitle>
                    <AlertDescription><ul className="list-disc pl-5">{data.errors.map((m) => <li key={m}>{m}</li>)}</ul></AlertDescription>
                  </Alert>
                )}
                {data.permittedFrom && (
                  <p className="text-sm">
                    On {dmy(data.date)} you may leave from <span className="font-medium tabular-nums">{data.permittedFrom}</span> (your shift ends at <span className="tabular-nums">{data.shiftEnd}</span>).
                  </p>
                )}
                <p className="text-sm">
                  This is permission <span className="font-medium tabular-nums">{data.nth}</span> of {data.limit} in your year of service, and <span className="font-medium tabular-nums">{data.monthNth}</span> of {data.monthLimit} this month.
                </p>
                {data.steps.length > 0 && <p className="text-sm">Approval: {data.steps.map((s) => s.name).join(" → ")}.</p>}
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
