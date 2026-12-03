"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { SearchableSelect } from "@/components/common/searchable-select";
import { allocateBedAction, allocationChoicesAction, setBedStatusAction, transferBedAction } from "../actions/ip-bed-actions";
import { MANUAL_STATUSES } from "../constants/ip-bed-constants";

// The beds that can be given and the admissions that wait for one, loaded when a dialog opens (the server checks the right).
function useChoices() {
  const [choices, setChoices] = useState(null);
  const [error, setError] = useState(null);
  const [, startTransition] = useTransition();
  useEffect(() => {
    let live = true;
    startTransition(async () => {
      try {
        const result = await unwrapAction(allocationChoicesAction());
        if (live) setChoices(result);
      } catch (e) {
        if (live) setError(e?.message ?? "The beds could not be loaded.");
      }
    });
    return () => {
      live = false;
    };
  }, []);
  return { choices, error };
}

function Shell({ title, description, onClose, pending, onSubmit, submitLabel, error, children, disabled }) {
  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={onSubmit} className="flex flex-col gap-3">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          {children}
          {error && <FieldError className="text-xs">{error}</FieldError>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={pending} onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={pending || disabled}>{pending ? "Saving..." : submitLabel}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// Gives an admission a bed. Either the bed is fixed (from the board) and the admission is chosen, or the admission is fixed (from its page) and the bed is chosen.
//   fixedBed: { id, label }    fixedAdmission: { id, ipNo, patientName }
export function AllocateDialog({ fixedBed = null, fixedAdmission = null, onClose }) {
  const router = useRouter();
  const { choices, error: loadError } = useChoices();
  const [admissionId, setAdmissionId] = useState(fixedAdmission ? String(fixedAdmission.id) : "");
  const [bedId, setBedId] = useState(fixedBed ? String(fixedBed.id) : "");
  const [error, setError] = useState(null);
  const [pending, startTransition] = useTransition();

  function submit(event) {
    event.preventDefault();
    if (!admissionId) return setError("Choose the admission.");
    if (!bedId) return setError("Choose the bed.");
    setError(null);
    startTransition(async () => {
      try {
        await unwrapAction(allocateBedAction({ admissionId: Number(admissionId), bedId: Number(bedId) }));
        notifySaved({ entity: "bed allocation", isEdit: false });
        onClose();
        router.refresh();
      } catch (e) {
        const message = e?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError("Couldn't allocate the bed", message);
      }
    });
  }

  return (
    <Shell title="Allocate a bed" description={fixedBed ? fixedBed.label : `${fixedAdmission.ipNo} · ${fixedAdmission.patientName}`} onClose={onClose} pending={pending} onSubmit={submit} submitLabel="Allocate" error={error ?? loadError}>
      {!fixedAdmission && (
        <Field className="gap-1">
          <FieldLabel htmlFor="allocAdmission" className="text-xs">Patient (admitted, no bed yet)</FieldLabel>
          <SearchableSelect id="allocAdmission" value={admissionId} onValueChange={setAdmissionId} placeholder={choices ? "Search by IP number or name" : "Loading..."} options={(choices?.admissions ?? []).map((a) => ({ value: String(a.id), label: `${a.ipNo} · ${a.patientName} (${a.uhid})` }))} />
          {choices && choices.admissions.length === 0 && <FieldDescription className="text-xs">Every admission already has a bed.</FieldDescription>}
        </Field>
      )}
      {!fixedBed && (
        <Field className="gap-1">
          <FieldLabel htmlFor="allocBed" className="text-xs">Bed (available)</FieldLabel>
          <SearchableSelect id="allocBed" value={bedId} onValueChange={setBedId} placeholder={choices ? "Search the beds" : "Loading..."} options={(choices?.beds ?? []).map((b) => ({ value: String(b.id), label: b.label }))} />
          {choices && choices.beds.length === 0 && <FieldDescription className="text-xs">No bed is available right now.</FieldDescription>}
        </Field>
      )}
    </Shell>
  );
}

// Moves the patient of an admission to another available bed (the old bed goes to cleaning), with the reason.   admission: { id, ipNo, patientName }
export function TransferDialog({ admission, onClose }) {
  const router = useRouter();
  const { choices, error: loadError } = useChoices();
  const [bedId, setBedId] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState(null);
  const [pending, startTransition] = useTransition();

  function submit(event) {
    event.preventDefault();
    if (!bedId) return setError("Choose the bed to move to.");
    if (reason.trim().length < 3) return setError("Give the reason for the transfer.");
    setError(null);
    startTransition(async () => {
      try {
        await unwrapAction(transferBedAction({ admissionId: admission.id, bedId: Number(bedId), reason: reason.trim() }));
        notifySaved({ entity: "bed transfer", name: admission.ipNo, isEdit: false });
        onClose();
        router.refresh();
      } catch (e) {
        const message = e?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError("Couldn't transfer the patient", message);
      }
    });
  }

  return (
    <Shell title="Transfer to another bed" description={`${admission.ipNo} · ${admission.patientName}. The bed they leave goes to cleaning.`} onClose={onClose} pending={pending} onSubmit={submit} submitLabel="Transfer" error={error ?? loadError}>
      <Field className="gap-1">
        <FieldLabel htmlFor="trBed" className="text-xs">Move to (available bed)</FieldLabel>
        <SearchableSelect id="trBed" value={bedId} onValueChange={setBedId} placeholder={choices ? "Search the beds" : "Loading..."} options={(choices?.beds ?? []).map((b) => ({ value: String(b.id), label: b.label }))} />
        {choices && choices.beds.length === 0 && <FieldDescription className="text-xs">No bed is available right now.</FieldDescription>}
      </Field>
      <Field className="gap-1">
        <FieldLabel htmlFor="trReason" className="text-xs">Reason</FieldLabel>
        <Textarea id="trReason" rows={2} maxLength={250} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="For example: needs ICU care" />
      </Field>
    </Shell>
  );
}

// Sets a bed's status by hand.   bed: { id, bedNo, status, statusNote }
export function StatusDialog({ bed, initial = null, onClose }) {
  const router = useRouter();
  const [status, setStatus] = useState(initial ?? (bed.status === "OCCUPIED" ? "AVAILABLE" : bed.status));
  const [note, setNote] = useState(bed.statusNote ?? "");
  const [error, setError] = useState(null);
  const [pending, startTransition] = useTransition();

  function submit(event) {
    event.preventDefault();
    setError(null);
    startTransition(async () => {
      try {
        await unwrapAction(setBedStatusAction(bed.id, { status, note: note.trim() }));
        notifySaved({ entity: "bed status", name: `Bed ${bed.bedNo}`, isEdit: true });
        onClose();
        router.refresh();
      } catch (e) {
        const message = e?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError("Couldn't change the bed", message);
      }
    });
  }

  return (
    <Shell title={`Bed ${bed.bedNo}: change the status`} description="Cleaning, maintenance, blocked and reserved are set by hand; Occupied comes from an allocation." onClose={onClose} pending={pending} onSubmit={submit} submitLabel="Save">
      <Field className="gap-1">
        <FieldLabel htmlFor="bedStatus" className="text-xs">Status</FieldLabel>
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger id="bedStatus" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {MANUAL_STATUSES.map((s) => (
              <SelectItem key={s.value} value={s.value}>
                {s.label} — {s.help}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      {status !== "AVAILABLE" && (
        <Field className="gap-1">
          <FieldLabel htmlFor="bedNote" className="text-xs">Note</FieldLabel>
          <Textarea id="bedNote" rows={2} maxLength={250} value={note} onChange={(e) => setNote(e.target.value)} placeholder="For example: reserved for Mr. Kumar, arriving at 4 pm" />
        </Field>
      )}
      {error && <FieldError className="text-xs">{error}</FieldError>}
    </Shell>
  );
}
