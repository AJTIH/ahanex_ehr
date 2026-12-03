"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { SearchableSelect } from "@/components/common/searchable-select";
import { administerDoseAction, giveAsNeededDoseAction, issueMedicineAction, orderMedicineAction, returnMedicineAction } from "../actions/ip-medicine-actions";
import { DOSE_STATUSES, LABELS, ROUTES, TIMINGS } from "../constants/medicine-constants";

const when = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
const OTHER = "none";

export function useSubmit(onDone) {
  const router = useRouter();
  const [error, setError] = useState(null);
  const [pending, startTransition] = useTransition();
  const submit = (task, failTitle) =>
    startTransition(async () => {
      setError(null);
      try {
        await task();
        onDone?.();
        router.refresh();
      } catch (e) {
        const message = e?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError(failTitle, message);
      }
    });
  return { error, setError, pending, submit };
}

export function Shell({ title, description, onClose, pending, onSubmit, submitLabel, error, destructive = false, children }) {
  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-lg">
        <form onSubmit={onSubmit} className="flex flex-col gap-3">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          {children}
          {error && <FieldError className="text-xs">{error}</FieldError>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={pending} onClick={onClose}>Cancel</Button>
            <Button type="submit" variant={destructive ? "destructive" : "default"} disabled={pending}>{pending ? "Saving..." : submitLabel}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function OrderDialog({ admission, pickers, today, onClose }) {
  const [itemId, setItemId] = useState("");
  const [dose, setDose] = useState("");
  const [route, setRoute] = useState("ORAL");
  const [freqChoice, setFreqChoice] = useState(OTHER);
  const [freqText, setFreqText] = useState("");
  const [asNeeded, setAsNeeded] = useState(false);
  const [timesPerDay, setTimesPerDay] = useState("");
  const [unitsPerDose, setUnitsPerDose] = useState("1");
  const [days, setDays] = useState("5");
  const [startDate, setStartDate] = useState(today);
  const [timing, setTiming] = useState("ANY");
  const [instructions, setInstructions] = useState("");
  const { error, setError, pending, submit } = useSubmit(() => {
    notifySaved({ entity: "medicine order", name: admission.ipNo, isEdit: false });
    onClose();
  });

  function chooseFrequency(value) {
    setFreqChoice(value);
    const f = pickers.frequencies.find((x) => x.name === value);
    if (f?.perDay) setTimesPerDay(String(Math.min(Math.max(Math.round(f.perDay), 1), 6)));
  }

  return (
    <Shell
      title="Order a medicine"
      description={`${admission.ipNo}. The doses go on the medication chart; the pharmacy issues the medicine.`}
      onClose={onClose}
      pending={pending}
      error={error}
      submitLabel="Order"
      onSubmit={(e) => {
        e.preventDefault();
        if (!itemId) return setError("Choose the medicine.");
        const frequency = freqChoice !== OTHER ? freqChoice : freqText.trim();
        if (!frequency) return setError("Choose or type the frequency.");
        submit(
          () => unwrapAction(orderMedicineAction({ admissionId: admission.id, itemId: Number(itemId), dose: dose.trim(), route, frequency, timesPerDay: asNeeded ? "" : timesPerDay.trim(), unitsPerDose: unitsPerDose.trim(), durationDays: days.trim(), startDate, timing, instructions: instructions.trim() })),
          "Couldn't order the medicine",
        );
      }}
    >
      <Field className="gap-1">
        <FieldLabel htmlFor="medItem" className="text-xs">Medicine</FieldLabel>
        <SearchableSelect id="medItem" value={itemId} onValueChange={setItemId} placeholder="Search the medicines" options={pickers.items.map((i) => ({ value: String(i.id), label: `${i.name} (${i.code})` }))} />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field className="gap-1">
          <FieldLabel htmlFor="medDose" className="text-xs">Dose</FieldLabel>
          <Input id="medDose" value={dose} maxLength={50} autoComplete="off" onChange={(e) => setDose(e.target.value)} placeholder="500 mg" />
        </Field>
        <Field className="gap-1">
          <FieldLabel htmlFor="medRoute" className="text-xs">Route</FieldLabel>
          <Select value={route} onValueChange={setRoute}>
            <SelectTrigger id="medRoute" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ROUTES.map((r) => (
                <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field className="gap-1 sm:col-span-2">
          <FieldLabel htmlFor="medFreq" className="text-xs">Frequency</FieldLabel>
          <SearchableSelect id="medFreq" value={freqChoice} onValueChange={chooseFrequency} noneLabel="Other (type it)" placeholder="Choose the frequency" options={pickers.frequencies.map((f) => ({ value: f.name, label: f.name }))} />
          {freqChoice === OTHER && <Input aria-label="Frequency (typed)" value={freqText} maxLength={150} autoComplete="off" onChange={(e) => setFreqText(e.target.value)} placeholder="For example: 8 hourly" />}
        </Field>
        <Field orientation="horizontal" className="sm:col-span-2">
          <Checkbox id="medSos" checked={asNeeded} onCheckedChange={(c) => setAsNeeded(c === true)} />
          <FieldLabel htmlFor="medSos" className="text-xs font-normal">As needed (SOS): no scheduled doses; each dose is recorded when it is given</FieldLabel>
        </Field>
        {!asNeeded && (
          <Field className="gap-1">
            <FieldLabel htmlFor="medTimes" className="text-xs">Doses a day (1 to 6)</FieldLabel>
            <Input id="medTimes" inputMode="numeric" value={timesPerDay} maxLength={1} onChange={(e) => setTimesPerDay(e.target.value.replace(/\D/g, ""))} />
          </Field>
        )}
        <Field className="gap-1">
          <FieldLabel htmlFor="medUnits" className="text-xs">Units a dose takes</FieldLabel>
          <Input id="medUnits" inputMode="decimal" value={unitsPerDose} autoComplete="off" onChange={(e) => setUnitsPerDose(e.target.value)} />
          <FieldDescription className="text-xs">Tablets, ml or vials in one dose: the pharmacy issues by this.</FieldDescription>
        </Field>
        <Field className="gap-1">
          <FieldLabel htmlFor="medDays" className="text-xs">Days</FieldLabel>
          <Input id="medDays" inputMode="numeric" value={days} maxLength={2} onChange={(e) => setDays(e.target.value.replace(/\D/g, ""))} />
        </Field>
        <Field className="gap-1">
          <FieldLabel htmlFor="medStart" className="text-xs">Starts</FieldLabel>
          <Input id="medStart" type="date" min={today} value={startDate} onChange={(e) => setStartDate(e.target.value)} />
        </Field>
        <Field className="gap-1">
          <FieldLabel htmlFor="medTiming" className="text-xs">Timing</FieldLabel>
          <Select value={timing} onValueChange={setTiming}>
            <SelectTrigger id="medTiming" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TIMINGS.map((t) => (
                <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field className="gap-1 sm:col-span-2">
          <FieldLabel htmlFor="medIns" className="text-xs">Instructions</FieldLabel>
          <Textarea id="medIns" rows={2} maxLength={250} value={instructions} onChange={(e) => setInstructions(e.target.value)} />
        </Field>
      </div>
    </Shell>
  );
}

export function ReasonDialog({ title, description, submitLabel, destructive, onSubmit, onClose }) {
  const [reason, setReason] = useState("");
  const { error, setError, pending, submit } = useSubmit(onClose);
  return (
    <Shell
      title={title}
      description={description}
      onClose={onClose}
      pending={pending}
      error={error}
      submitLabel={submitLabel}
      destructive={destructive}
      onSubmit={(e) => {
        e.preventDefault();
        if (reason.trim().length < 3) return setError("Give a reason.");
        submit(() => onSubmit(reason.trim()), title);
      }}
    >
      <Field className="gap-1">
        <FieldLabel htmlFor="medReason" className="text-xs">Reason</FieldLabel>
        <Textarea id="medReason" rows={2} maxLength={250} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </Shell>
  );
}

// Records what happened to a scheduled dose.
export function AdministerDialog({ admission, dose, today, onClose }) {
  const [status, setStatus] = useState("GIVEN");
  const [givenDose, setGivenDose] = useState(dose.dose);
  const [remarks, setRemarks] = useState("");
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const { error, setError, pending, submit } = useSubmit(() => {
    notifySaved({ entity: "dose", name: dose.itemName, isEdit: false });
    onClose();
  });
  return (
    <Shell
      title={`${dose.itemName}: record the dose`}
      description={`${admission.ipNo} · due ${when(dose.scheduledAt)} · ${dose.dose} ${LABELS.route[dose.route] ?? dose.route}${dose.timing !== "ANY" ? ` · ${LABELS.timing[dose.timing]}` : ""}`}
      onClose={onClose}
      pending={pending}
      error={error}
      submitLabel="Record"
      onSubmit={(e) => {
        e.preventDefault();
        if (status !== "GIVEN" && remarks.trim().length < 1) return setError("Give the reason.");
        submit(() => unwrapAction(administerDoseAction(admission.id, dose.id, { status, givenDose: givenDose.trim(), remarks: remarks.trim(), actualDate: date, actualTime: time })), "Couldn't record the dose");
      }}
    >
      <Field className="gap-1">
        <FieldLabel htmlFor="doseStatus" className="text-xs">What happened</FieldLabel>
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger id="doseStatus" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {DOSE_STATUSES.map((s) => (
              <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      {status === "GIVEN" && (
        <Field className="gap-1">
          <FieldLabel htmlFor="doseGiven" className="text-xs">Dose given</FieldLabel>
          <Input id="doseGiven" value={givenDose} maxLength={50} autoComplete="off" onChange={(e) => setGivenDose(e.target.value)} />
        </Field>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field className="gap-1">
          <FieldLabel htmlFor="doseDate" className="text-xs">Date</FieldLabel>
          <Input id="doseDate" type="date" max={today} value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field className="gap-1">
          <FieldLabel htmlFor="doseTime" className="text-xs">Time</FieldLabel>
          <Input id="doseTime" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
        </Field>
        <FieldDescription className="text-xs sm:col-span-2">Leave the date and time empty for now.</FieldDescription>
      </div>
      <Field className="gap-1">
        <FieldLabel htmlFor="doseRemarks" className="text-xs">{status === "GIVEN" ? "Remarks (optional)" : "Reason"}</FieldLabel>
        <Textarea id="doseRemarks" rows={2} maxLength={250} value={remarks} onChange={(e) => setRemarks(e.target.value)} />
      </Field>
    </Shell>
  );
}

// An as-needed dose given now.
export function AsNeededDialog({ admission, order, onClose }) {
  const [givenDose, setGivenDose] = useState(order.dose);
  const [remarks, setRemarks] = useState("");
  const { error, pending, submit } = useSubmit(() => {
    notifySaved({ entity: "dose", name: order.itemName, isEdit: false });
    onClose();
  });
  return (
    <Shell
      title={`${order.itemName}: dose given now`}
      description={`${admission.ipNo} · as needed (${order.dose}).`}
      onClose={onClose}
      pending={pending}
      error={error}
      submitLabel="Record"
      onSubmit={(e) => {
        e.preventDefault();
        submit(() => unwrapAction(giveAsNeededDoseAction(admission.id, order.id, { givenDose: givenDose.trim(), remarks: remarks.trim() })), "Couldn't record the dose");
      }}
    >
      <Field className="gap-1">
        <FieldLabel htmlFor="sosGiven" className="text-xs">Dose given</FieldLabel>
        <Input id="sosGiven" value={givenDose} maxLength={50} autoComplete="off" onChange={(e) => setGivenDose(e.target.value)} />
      </Field>
      <Field className="gap-1">
        <FieldLabel htmlFor="sosRemarks" className="text-xs">Why it was needed</FieldLabel>
        <Textarea id="sosRemarks" rows={2} maxLength={250} value={remarks} onChange={(e) => setRemarks(e.target.value)} />
      </Field>
    </Shell>
  );
}

// The pharmacy issues medicine: for an order (the medicine is fixed) or as an emergency issue (any medicine, with the reason).
export function IssueDialog({ admission, pickers, order = null, onClose }) {
  const need = order?.estimatedQty != null ? Math.max(order.estimatedQty - order.issuedNet, 0) : null;
  const [itemId, setItemId] = useState("");
  const [quantity, setQuantity] = useState(need ? String(need) : "");
  const [remarks, setRemarks] = useState("");
  const { error, setError, pending, submit } = useSubmit(() => {
    notifySaved({ entity: "medicine issue", name: admission.ipNo, isEdit: false });
    onClose();
  });
  return (
    <Shell
      title={order ? `Issue ${order.itemName}` : "Emergency issue (no order)"}
      description={order ? `${admission.ipNo} · ${order.dose} ${order.frequency}${need !== null ? ` · ${need} more needed for the course` : ""}. Batches are taken earliest expiry first.` : `${admission.ipNo} · for a medicine needed at once, before the doctor's order. A reason is required.`}
      onClose={onClose}
      pending={pending}
      error={error}
      submitLabel="Issue"
      onSubmit={(e) => {
        e.preventDefault();
        if (!order && !itemId) return setError("Choose the medicine.");
        submit(() => unwrapAction(issueMedicineAction({ admissionId: admission.id, orderId: order ? order.id : "", itemId: order ? "" : Number(itemId), quantity: quantity.trim(), remarks: remarks.trim() })), "Couldn't issue the medicine");
      }}
    >
      {!order && (
        <Field className="gap-1">
          <FieldLabel htmlFor="issItem" className="text-xs">Medicine</FieldLabel>
          <SearchableSelect id="issItem" value={itemId} onValueChange={setItemId} placeholder="Search the medicines" options={pickers.items.map((i) => ({ value: String(i.id), label: `${i.name} (${i.code})` }))} />
        </Field>
      )}
      <Field className="gap-1">
        <FieldLabel htmlFor="issQty" className="text-xs">Quantity ({order?.unit ?? "units"})</FieldLabel>
        <Input id="issQty" inputMode="numeric" value={quantity} maxLength={6} onChange={(e) => setQuantity(e.target.value.replace(/\D/g, ""))} />
      </Field>
      <Field className="gap-1">
        <FieldLabel htmlFor="issRemarks" className="text-xs">{order ? "Remarks (optional)" : "Reason"}</FieldLabel>
        <Textarea id="issRemarks" rows={2} maxLength={250} value={remarks} onChange={(e) => setRemarks(e.target.value)} />
      </Field>
    </Shell>
  );
}

export function ReturnDialog({ admission, issue, onClose }) {
  const left = issue.quantity - issue.returnedQty;
  const [quantity, setQuantity] = useState(String(left));
  const [reason, setReason] = useState("");
  const { error, setError, pending, submit } = useSubmit(() => {
    notifySaved({ entity: "medicine return", name: issue.itemName, isEdit: false });
    onClose();
  });
  return (
    <Shell
      title={`Take back ${issue.itemName}`}
      description={`Batch ${issue.batchNo} · ${left} of ${issue.quantity} can come back. It goes into the same batch and the patient is charged for what was kept.`}
      onClose={onClose}
      pending={pending}
      error={error}
      submitLabel="Take back"
      onSubmit={(e) => {
        e.preventDefault();
        if (reason.trim().length < 3) return setError("Give a reason.");
        submit(() => unwrapAction(returnMedicineAction(admission.id, issue.id, { quantity: quantity.trim(), reason: reason.trim() })), "Couldn't take the medicine back");
      }}
    >
      <Field className="gap-1">
        <FieldLabel htmlFor="retQty" className="text-xs">Quantity</FieldLabel>
        <Input id="retQty" inputMode="numeric" value={quantity} maxLength={6} onChange={(e) => setQuantity(e.target.value.replace(/\D/g, ""))} />
      </Field>
      <Field className="gap-1">
        <FieldLabel htmlFor="retReason" className="text-xs">Reason</FieldLabel>
        <Textarea id="retReason" rows={2} maxLength={250} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="For example: the order was stopped" />
      </Field>
    </Shell>
  );
}
