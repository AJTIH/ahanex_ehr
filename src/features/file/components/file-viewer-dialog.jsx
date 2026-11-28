"use client";

import { useEffect, useMemo } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PdfCanvasViewer } from "./pdf-canvas-viewer";
import { ProtectedSurface } from "./protected-surface";

// A large modal for images and PDFs. The honest limits:
//  - A blob keeps a reusable address out of the page, but the bytes still pass through the browser: anyone allowed
//    to open a file can capture it. Real protection is server side (permission, one-time links, no caching,
//    encryption at rest, audit). Here we remove the EASY routes: right-click, drag, selection, copy, Save/Print
//    shortcuts and printing, and for PDFs there is no browser PDF toolbar at all (pages are drawn on canvases).
//  - The watermark (who opened it, and when) makes a leak traceable; it cannot stop a screenshot.
export function FileViewerDialog({ open, onOpenChange, blob, name, mime, viewerName, viewOnly, allowDownload = false, allowPrint = false, watermarkLines = null, onDownload }) {
  // A new stamp each time a file is opened (the blob changes), so the time on screen is the time of THIS view.
  const stamp = useMemo(() => (blob ? `${viewerName} · ${new Date().toLocaleString()}` : viewerName), [viewerName, blob]);
  // Document files arrive with the server's traceable lines (view UUID, who, when, IP, location, device); others keep the short stamp.
  const lines = Array.isArray(watermarkLines) && watermarkLines.length > 0 ? watermarkLines : null;
  const isImage = mime?.startsWith("image/");
  const isPdf = mime === "application/pdf";

  // The image gets an object URL typed from the server's own record (verified from the file's bytes at upload).
  const imageUrl = useMemo(() => (blob && isImage ? URL.createObjectURL(new Blob([blob], { type: mime })) : null), [blob, isImage, mime]);
  useEffect(() => () => imageUrl && URL.revokeObjectURL(imageUrl), [imageUrl]);

  // Built once per file: pdf.js must not be restarted by a re-render.
  const pdfBlob = useMemo(() => (blob && isPdf ? new Blob([blob], { type: "application/pdf" }) : null), [blob, isPdf]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="flex h-[92dvh] max-h-[92dvh] w-[95vw] max-w-[95vw] flex-col gap-2 overflow-hidden p-3 sm:max-w-[95vw]"
        data-testid="file-viewer"
      >
        <DialogHeader className="pr-10">
          <DialogTitle className="truncate">{name}</DialogTitle>
          <DialogDescription>
            {viewOnly ? "View only — saving and printing are disabled for this file." : "Opened for viewing."} This view is recorded.
          </DialogDescription>
        </DialogHeader>

        <ProtectedSurface allowPrint={allowPrint} className="relative min-h-0 flex-1 overflow-hidden rounded-md border border-border bg-muted/30">
          {pdfBlob && <PdfCanvasViewer blob={pdfBlob} allowDownload={allowDownload && !viewOnly} onDownload={onDownload} />}

          {imageUrl && (
            <div className="flex size-full items-center justify-center overflow-auto p-2">
              {/* eslint-disable-next-line @next/next/no-img-element -- a private blob: URL; next/image cannot optimise it */}
              <img src={imageUrl} alt={name} draggable={false} className="max-h-full max-w-full select-none object-contain" />
              {/* transparent layer: nothing underneath can be dragged, long-pressed or opened in a new tab */}
              <div className="absolute inset-0" aria-hidden />
            </div>
          )}

          {blob && !isImage && !isPdf && <p className="p-6 text-sm text-muted-foreground">This file type cannot be previewed here.</p>}

          {/* Repeating, non-clickable watermark over the content. */}
          <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
            <div className="absolute -inset-1/2 flex -rotate-12 flex-wrap content-around justify-around gap-x-10 gap-y-14 opacity-[0.12]">
              {Array.from({ length: lines ? 36 : 80 }, (_, i) => (
                <span key={i} className="whitespace-nowrap text-sm font-semibold text-foreground" data-watermark>
                  {lines ? lines.map((line, n) => <span key={n} className="block text-xs">{line}</span>) : stamp}
                </span>
              ))}
            </div>
          </div>
        </ProtectedSurface>
      </DialogContent>
    </Dialog>
  );
}
