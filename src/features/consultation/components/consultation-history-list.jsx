"use client";

import { useState } from "react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError } from "@/lib/notify";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { historyEntryAction } from "../actions/consultation-actions";
import { PaperSheet } from "./history-paper-sheet";

const dmy = (iso) => iso.split("-").reverse().join("/");

// The earlier consultations; clicking one opens its whole record (initial assessment, vitals, diagnosis, prescription, advice ...) as one A4 sheet
// in a modal exactly as wide as A4. The sheet is at least A4 high and grows with its content; the modal scrolls when it is taller than the window.
export function ConsultationHistoryList({ history }) {
  const [open, setOpen] = useState(false);
  const [loadingId, setLoadingId] = useState(null);
  const [data, setData] = useState(null);

  async function show(h) {
    setLoadingId(h.visitId);
    try {
      setData(await unwrapAction(historyEntryAction(h.visitId)));
      setOpen(true);
    } catch (error) {
      notifyError("Couldn't open the consultation", error?.message);
    } finally {
      setLoadingId(null);
    }
  }

  return (
    <>
      <div className="flex flex-col divide-y">
        {history.length === 0 && <p className="text-sm text-muted-foreground">No earlier consultations.</p>}
        {history.map((h) => (
          <button
            key={h.consultationId}
            type="button"
            disabled={loadingId !== null}
            onClick={() => show(h)}
            className="flex w-full flex-col gap-0.5 py-2 text-left text-sm first:pt-0 last:pb-0 hover:bg-muted/50 disabled:opacity-60"
          >
            <span className="flex items-center justify-between gap-2">
              <span className="font-medium">{dmy(h.visitDate)}</span>
              <span className="truncate text-xs text-muted-foreground">{loadingId === h.visitId ? "Opening..." : h.doctorName}</span>
            </span>
            <span className="truncate">{h.diagnoses ?? h.chiefComplaint ?? "—"}</span>
            <span className="text-xs text-muted-foreground">
              {h.prescriptionCount} {h.prescriptionCount === 1 ? "medicine" : "medicines"}
              {h.followUpDate ? ` · follow-up ${dmy(h.followUpDate)}` : ""}
            </span>
          </button>
        ))}
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[95svh] w-[210mm] max-w-[96vw] gap-0 overflow-y-auto p-0 sm:max-w-[210mm]">
          <DialogTitle className="sr-only">Consultation of {data ? dmy(data.entry.visitDate) : ""}</DialogTitle>
          <DialogDescription className="sr-only">The whole record of this earlier consultation.</DialogDescription>
          {data && <PaperSheet entry={data.entry} patient={data.patient} campusName={data.campusName} />}
        </DialogContent>
      </Dialog>
    </>
  );
}
