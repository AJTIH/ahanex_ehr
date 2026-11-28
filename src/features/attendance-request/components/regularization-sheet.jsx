"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ClipboardCheck } from "lucide-react";
import { previewRegularizationAction, submitRegularizationAction } from "@/features/attendance-request/actions/attendance-request-actions";
import { MISSING, MISSING_LABELS } from "@/features/attendance-request/constants/request-constants";
import { unwrapAction } from "@/lib/action-result";
import { notifyError } from "@/lib/notify";
import { toast } from "sonner";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";

const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DEBOUNCE_MS = 400;
const dmy = (iso) => `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}`;

// The "Missed-punch request" sheet. Every valid change asks the server what would happen (how the day reads, the last day it can be asked for, which request of the
// year this would be, who approves it) and shows it BEFORE anything is sent; Send is enabled only when the server found no error. The server checks everything again
// when the request is sent. `defaultDate` pre-fills the day; a parent that opens the sheet itself passes `open` / `onOpenChange` and `hideTrigger`.
export function RegularizationSheet({ defaultDate = "", open: openProp, onOpenChange: onOpenChangeProp, hideTrigger = false }) {
  const router = useRouter();
  const online = useOnlineStatus();
  const [openState, setOpenState] = useState(false);
  const open = openProp ?? openState;
  const [pending, startTransition] = useTransition();
  const blank = { date: defaultDate, missing: "", claimedIn: "", claimedOut: "", reason: "" };
  const [form, setForm] = useState(blank);
  const [preview, setPreview] = useState({ key: null, data: null, error: null });
  const ticket = useRef(0);

  const set = (patch) => setForm((current) => ({ ...current, ...patch }));
  const needsIn = form.missing === MISSING.IN || form.missing === MISSING.BOTH;
  const needsOut = form.missing === MISSING.OUT || form.missing === MISSING.BOTH;
  const ready = ISO.test(form.date) && Boolean(form.missing) && (!needsIn || TIME.test(form.claimedIn)) && (!needsOut || TIME.test(form.claimedOut));

  const payload = { date: form.date, missing: form.missing, claimedIn: needsIn ? form.claimedIn : "", claimedOut: needsOut ? form.claimedOut : "", reason: form.reason.trim() || "Request" };
  const key = JSON.stringify([payload.date, payload.missing, payload.claimedIn, payload.claimedOut]);

  useEffect(() => {
    if (!open || !ready) return undefined;
    const mine = ++ticket.current;
    const handle = setTimeout(async () => {
      try {
        const data = await unwrapAction(previewRegularizationAction(payload));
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

  const fresh = ready && preview.key === key; // the preview on screen was made for exactly these inputs
  const loading = ready && !fresh;
  const data = fresh ? preview.data : null;
  const reasonOk = form.reason.trim().length >= 3;
  const canSend = Boolean(data) && data.errors.length === 0 && reasonOk && online && !pending;

  function send() {
    startTransition(async () => {
      try {
        const sent = await unwrapAction(submitRegularizationAction({ ...payload, reason: form.reason.trim() }));
        toast.success(`Missed-punch request ${sent.requestNo} sent for approval`);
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
            <ClipboardCheck />Missed-punch request
          </Button>
        </SheetTrigger>
      )}
      <SheetContent className="w-full gap-0 overflow-y-auto sm:max-w-xl">
        <SheetHeader>
          <SheetTitle>Missed-punch request</SheetTitle>
          <SheetDescription>Ask for a day on which you forgot a punch to be counted as present. You see who will approve it and the last day you can ask before you send.</SheetDescription>
        </SheetHeader>
        <div className="flex flex-col gap-4 px-4 pb-4">
          <Field className="gap-1">
            <FieldLabel htmlFor="reg-date" className={`text-xs ${REQUIRED}`}>Day of the missed punch</FieldLabel>
            <Input id="reg-date" type="date" value={form.date} onChange={(e) => set({ date: e.target.value })} />
          </Field>
          <Field className="gap-1">
            <FieldLabel htmlFor="reg-missing" className={`text-xs ${REQUIRED}`}>Which punch did you miss</FieldLabel>
            <Select value={form.missing || undefined} onValueChange={(value) => set({ missing: value })}>
              <SelectTrigger id="reg-missing" className="w-full"><SelectValue placeholder="Choose" /></SelectTrigger>
              <SelectContent>
                {Object.entries(MISSING_LABELS).map(([value, label]) => (
                  <SelectItem key={value} value={value}>{label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            {needsIn && (
              <Field className="gap-1">
                <FieldLabel htmlFor="reg-in" className={`text-xs ${REQUIRED}`}>Time you came</FieldLabel>
                <Input id="reg-in" type="time" value={form.claimedIn} onChange={(e) => set({ claimedIn: e.target.value })} />
              </Field>
            )}
            {needsOut && (
              <Field className="gap-1">
                <FieldLabel htmlFor="reg-out" className={`text-xs ${REQUIRED}`}>Time you left</FieldLabel>
                <Input id="reg-out" type="time" value={form.claimedOut} onChange={(e) => set({ claimedOut: e.target.value })} />
              </Field>
            )}
          </div>
          <Field className="gap-1">
            <FieldLabel htmlFor="reg-reason" className={`text-xs ${REQUIRED}`}>Reason</FieldLabel>
            <Textarea id="reg-reason" rows={3} maxLength={500} value={form.reason} onChange={(e) => set({ reason: e.target.value })} />
          </Field>

          <section aria-live="polite" className="flex flex-col gap-3 rounded-lg border bg-muted/30 p-3">
            <h3 className="text-sm font-semibold">What will happen</h3>
            {!ready && <p className="text-sm text-muted-foreground">Choose the day, which punch you missed and the time.</p>}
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
                <p className="text-sm">
                  The sheet reads {dmy(data.date)} as <span className="font-medium">{data.dayText}</span>. The last day you can ask for it is{" "}
                  <span className="font-medium tabular-nums">{dmy(data.deadline)}</span>.
                </p>
                <p className="text-sm">
                  This is your <span className="font-medium tabular-nums">{data.nth}</span> missed-punch request in your employee year; more than {data.level1Max} needs a longer approval, and more than {data.limit} needs management as well.
                </p>
                {data.steps.length > 0 && (
                  <p className="text-sm">Approval: {data.steps.map((s) => s.name).join(" → ")}{data.steps.some((s) => s.skippable) && ". A step is skipped when nobody else can decide it (for example when you are the head)"}.</p>
                )}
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
