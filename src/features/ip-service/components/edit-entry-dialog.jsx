"use client";

import { useEffect, useState } from "react";
import { unwrapAction } from "@/lib/action-result";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { loadServiceEntryAction } from "../actions/ip-service-actions";
import { ServiceGrid, editRows, localInput, newRequestId } from "./service-grid";

// The lines of a loaded entry in the grid, ready to change.
function EditForm({ data, onSaved }) {
  const { admission, batch, pickers, rights, consultantDoctorId, today } = data;
  const [rows, setRows] = useState(() => editRows(batch));
  const [entryAt, setEntryAt] = useState(() => localInput(batch.entryAt));
  const [requestId, setRequestId] = useState(newRequestId);
  return <ServiceGrid admission={admission} pickers={pickers} rights={rights} consultantDoctorId={consultantDoctorId} nowLocal={`${today}T23:59`} editBatch={batch} onEdited={onSaved} state={{ rows, setRows, entryAt, setEntryAt, requestId, setRequestId }} />;
}

// Edit of one entry of the list.   entry: a row of ipServiceService.entries()
export function EditEntryDialog({ entry, onClose }) {
  const [result, setResult] = useState({ data: null, error: null });

  useEffect(() => {
    let cancelled = false;
    unwrapAction(loadServiceEntryAction(entry.id))
      .then((data) => !cancelled && setResult({ data, error: null }))
      .catch((error) => !cancelled && setResult({ data: null, error: error?.message ?? "The entry could not be opened." }));
    return () => {
      cancelled = true;
    };
  }, [entry.id]);

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      {/* A click outside does not close it, so typed changes are not lost by accident. */}
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-6xl" onInteractOutside={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>Edit service entry {entry.serviceNo}</DialogTitle>
          <DialogDescription>{entry.patientName} · {entry.ipNo} · {entry.uhid}</DialogDescription>
        </DialogHeader>
        {result.error && <p role="alert" className="text-sm text-destructive">{result.error}</p>}
        {!result.data && !result.error && <p role="status" className="py-8 text-center text-sm text-muted-foreground">Loading...</p>}
        {result.data && <EditForm data={result.data} onSaved={onClose} />}
      </DialogContent>
    </Dialog>
  );
}
