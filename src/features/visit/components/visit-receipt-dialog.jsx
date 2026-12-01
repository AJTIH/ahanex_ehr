"use client";

import { useEffect, useState } from "react";
import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PdfCanvasViewer } from "@/features/file/components/pdf-canvas-viewer";
import { printPdfBlob } from "@/features/visit/lib/print-pdf-blob";

// The receipt PDF of a visit in a modal, shown right after the visit is saved. The PDF is fetched from the server route (which checks the
// right and the campus) and drawn with the same pdf.js viewer as the file viewer; Download saves it, Print prints it from this page (no new tab).
//   visitId   the saved visit (null = closed)      visitNo   shown in the title      onClose   called once the modal is closed
export function VisitReceiptDialog({ visitId, visitNo, onClose }) {
  const [printing, setPrinting] = useState(false);
  const [printFailed, setPrintFailed] = useState(false);
  const [loaded, setLoaded] = useState({ id: null, blob: null, failed: false }); // the result of the fetch, tagged with the visit it belongs to

  useEffect(() => {
    if (!visitId) return undefined;
    let cancelled = false;
    fetch(`/api/visits/${visitId}/receipt`, { credentials: "same-origin" })
      .then((response) => (response.ok ? response.blob() : Promise.reject(new Error("receipt"))))
      .then((data) => !cancelled && setLoaded({ id: visitId, blob: new Blob([data], { type: "application/pdf" }), failed: false }))
      .catch(() => !cancelled && setLoaded({ id: visitId, blob: null, failed: true }));
    return () => {
      cancelled = true;
    };
  }, [visitId]);

  const blob = loaded.id === visitId ? loaded.blob : null;
  const failed = loaded.id === visitId && loaded.failed;
  const fileName = `receipt-${visitNo ?? visitId}.pdf`;
  const withUrl = (action) => {
    const url = URL.createObjectURL(blob);
    action(url);
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };
  const download = () =>
    withUrl((url) => {
      const link = document.createElement("a");
      link.href = url;
      link.download = fileName;
      link.click();
    });
  async function print() {
    setPrinting(true);
    setPrintFailed(false);
    try {
      await printPdfBlob(blob);
    } catch {
      setPrintFailed(true);
    } finally {
      setPrinting(false);
    }
  }

  return (
    <Dialog open={Boolean(visitId)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex h-[90dvh] max-h-[90dvh] w-[95vw] flex-col gap-2 overflow-hidden p-3 sm:max-w-5xl" data-testid="visit-receipt">
        <DialogHeader className="pr-10">
          <DialogTitle>Receipt{visitNo ? ` ${visitNo}` : ""}</DialogTitle>
          <DialogDescription>Saved. Download or print the receipt, then close to continue.</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-hidden rounded-md border border-border">
          {failed && <p role="alert" className="p-6 text-sm text-destructive">The receipt could not be opened. Open it from the visit slip.</p>}
          {!failed && blob && <PdfCanvasViewer blob={blob} allowDownload onDownload={download} />}
          {!failed && !blob && <p role="status" className="p-6 text-sm text-muted-foreground">Preparing the receipt…</p>}
        </div>
        <div className="flex items-center justify-end gap-2">
          {printFailed && <p role="alert" className="mr-auto text-xs text-destructive">Could not print. Use Download and print the file.</p>}
          <Button type="button" variant="outline" onClick={print} disabled={!blob || printing}>
            <Printer /> {printing ? "Preparing..." : "Print"}
          </Button>
          <Button type="button" onClick={onClose}>Close</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
