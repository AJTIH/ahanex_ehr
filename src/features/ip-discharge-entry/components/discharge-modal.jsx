"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { LogOut, XCircle } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ReasonDialog } from "@/features/ip-medicine/components/medicine-dialogs";
import { ageSexText } from "@/features/patient/rules/patient-normalize";
import { cancelAllPendingAction, cancelPendingAction, enterDischargeAction, pendingRequestsAction } from "../actions/ip-discharge-entry-actions";
import { DISCHARGE_TYPES, PENDING_KINDS } from "../constants/discharge-entry-constants";

const when = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
// Now on the clinic's clock (UTC+05:30) as the value of a date-time box.
const nowInClinic = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 16);

const Fact = ({ label, children }) => (
  <div className="flex flex-col">
    <span className="text-xs text-muted-foreground">{label}</span>
    <span className="text-sm font-medium">{children || "—"}</span>
  </div>
);

// The discharge entry of one admitted patient: what is pending against them on the left (each can be cancelled), the patient and the discharge reason, date
// and time on the right. Saving marks the patient discharged and checks the room out.   row: a line of the admitted list
export function DischargeModal({ row, canEnter, onClose }) {
  const router = useRouter();
  const [state, setState] = useState({ loading: true, error: null, data: null });
  const [cancelling, setCancelling] = useState(null); // an item, or "ALL"
  const [type, setType] = useState("NORMAL");
  const [typeNote, setTypeNote] = useState("");
  const [at, setAt] = useState(nowInClinic);
  const [error, setError] = useState(null);
  const [pending, startTransition] = useTransition();

  const [version, setVersion] = useState(0);
  useEffect(() => {
    let alive = true;
    unwrapAction(pendingRequestsAction(row.admissionId))
      .then((data) => alive && setState({ loading: false, error: null, data }))
      .catch((e) => alive && setState({ loading: false, error: e?.message ?? "Couldn't load the pending requests.", data: null }));
    return () => {
      alive = false;
    };
  }, [row.admissionId, version]);
  const load = async () => setVersion((v) => v + 1);

  const items = state.data?.items ?? [];
  const patient = state.data?.patient ?? row;

  function save() {
    setError(null);
    if (!at) return setError("Enter the discharge date and time.");
    startTransition(async () => {
      try {
        await unwrapAction(enterDischargeAction(row.admissionId, { type, typeNote, dischargedAt: at }));
        notifySaved({ entity: "discharge", name: row.ipNo, isEdit: false });
        onClose();
        router.refresh();
      } catch (e) {
        const message = e?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError("Couldn't save the discharge", message);
      }
    });
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle>Discharge · <span className="font-mono">{row.ipNo}</span> · {row.patientName}</DialogTitle>
          <DialogDescription>Cancel whatever is pending, then enter the reason and the date and time. The patient is marked discharged and the room is checked out.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 lg:grid-cols-[1fr_22rem]">
          <section className="flex flex-col gap-2" aria-label="Pending requests">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">Pending requests {state.data && <Badge variant="outline">{items.length}</Badge>}</h3>
              {items.length > 1 && (
                <Button type="button" size="sm" variant="outline" onClick={() => setCancelling("ALL")}><XCircle /> Cancel all pending</Button>
              )}
            </div>
            {state.loading && <p className="text-sm text-muted-foreground">Loading...</p>}
            {state.error && <p role="alert" className="text-sm text-destructive">{state.error}</p>}
            {state.data && items.length === 0 && <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">Nothing is pending against this patient.</p>}
            <ul className="flex flex-col gap-2">
              {items.map((i) => (
                <li key={`${i.kind}-${i.id}`} className="flex items-center gap-3 rounded-md border p-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{i.name}</p>
                    <p className="text-xs text-muted-foreground">{PENDING_KINDS[i.kind].label}{i.detail ? ` · ${i.detail}` : ""} · ordered {when(i.orderedAt)}</p>
                  </div>
                  <Button type="button" size="sm" variant="outline" onClick={() => setCancelling(i)}>Cancel</Button>
                </li>
              ))}
            </ul>
          </section>

          <section className="flex flex-col gap-3 rounded-lg border bg-muted/30 p-3" aria-label="Patient and discharge">
            <div className="grid grid-cols-2 gap-x-3 gap-y-2">
              <Fact label="Patient">{patient.patientName}</Fact>
              <Fact label="Age / gender">{ageSexText(patient)}</Fact>
              <Fact label="UHID"><span className="font-mono">{patient.uhid}</span></Fact>
              <Fact label="IP no."><span className="font-mono">{patient.ipNo}</span></Fact>
              <Fact label="Ward / bed">{[patient.roomName, patient.bedNo && `Bed ${patient.bedNo}`].filter(Boolean).join(" · ")}</Fact>
              <Fact label="Doctor">{patient.consultantDoctorName}</Fact>
              <Fact label="Admitted">{patient.admittedAt && when(patient.admittedAt)}</Fact>
              <Fact label="Payer">{patient.insuranceType}</Fact>
            </div>
            <div className="mt-1 flex flex-col gap-3 border-t pt-3">
              <Field className="gap-1">
                <FieldLabel htmlFor="dischargeType" className="text-xs">Discharge reason</FieldLabel>
                <Select value={type} onValueChange={setType} disabled={!canEnter}>
                  <SelectTrigger id="dischargeType"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {DISCHARGE_TYPES.map((t) => (
                      <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field className="gap-1">
                <FieldLabel htmlFor="dischargeNote" className="text-xs">Details (optional)</FieldLabel>
                <Input id="dischargeNote" value={typeNote} maxLength={250} placeholder="Where transferred, cause of death ..." onChange={(e) => setTypeNote(e.target.value)} disabled={!canEnter} />
              </Field>
              <Field className="gap-1">
                <FieldLabel htmlFor="dischargeAt" className="text-xs">Discharge date and time</FieldLabel>
                <Input id="dischargeAt" type="datetime-local" value={at} max={nowInClinic()} onChange={(e) => setAt(e.target.value)} disabled={!canEnter} />
              </Field>
              {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
              {items.length > 0 && <p className="text-xs text-muted-foreground">Cancel the pending requests to enable Save.</p>}
              <Button type="button" disabled={!canEnter || pending || state.loading || items.length > 0} onClick={save}>
                <LogOut /> {pending ? "Saving..." : "Save discharge"}
              </Button>
              {!canEnter && <p className="text-xs text-muted-foreground">You can see this patient but not enter a discharge.</p>}
            </div>
          </section>
        </div>
        {cancelling && (
          <ReasonDialog
            title={cancelling === "ALL" ? "Cancel all pending requests" : `Cancel ${PENDING_KINDS[cancelling.kind].label.toLowerCase()}`}
            description={cancelling === "ALL" ? `Cancels all ${items.length} pending requests of ${row.patientName}.` : `${cancelling.name} for ${row.patientName}.`}
            submitLabel="Cancel request"
            destructive
            onClose={() => setCancelling(null)}
            onSubmit={async (reason) => {
              if (cancelling === "ALL") await unwrapAction(cancelAllPendingAction(row.admissionId, { reason }));
              else await unwrapAction(cancelPendingAction(row.admissionId, { kind: cancelling.kind, id: cancelling.id, reason }));
              await load();
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
