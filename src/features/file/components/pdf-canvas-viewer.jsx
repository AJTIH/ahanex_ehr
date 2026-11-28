"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Download, Loader2, Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";

// Draws a PDF page by page onto <canvas> elements with pdf.js, instead of handing it to the browser's own PDF
// viewer — that viewer always carries Download / Print / Save buttons and cannot be switched off. Here there is no
// text layer (nothing to select or copy), no print/save/open controls, and the bytes go to pdf.js as an in-memory
// array, never as a URL. A Download button is shown ONLY when the caller says downloading is allowed.
//
// Limit, stated plainly: whoever can see a page can still photograph or screenshot it. This removes the easy routes.

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 3;
const ZOOM_STEP = 0.25;
const MAX_DPR = 2;
const MAX_CANVAS_PIXELS = 16_000_000;

let pdfjsPromise;
function loadPdfjs() {
  pdfjsPromise ??= import("pdfjs-dist").then((pdfjs) => {
    pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
    return pdfjs;
  });
  return pdfjsPromise;
}

function PdfPage({ pdf, number, cssWidth, ratio, root }) {
  const holder = useRef(null);
  const canvas = useRef(null);
  const [near, setNear] = useState(false);
  const height = Math.round(cssWidth * ratio);

  // Render only pages that are close to the scroll window — a 200-page PDF never draws 200 canvases at once.
  useEffect(() => {
    if (!holder.current || !root) return undefined;
    const observer = new IntersectionObserver(([entry]) => setNear(entry.isIntersecting), { root, rootMargin: "800px 0px" });
    observer.observe(holder.current);
    return () => observer.disconnect();
  }, [root]);

  useEffect(() => {
    if (!near || !canvas.current || cssWidth < 50) return undefined;
    let task;
    let cancelled = false;
    (async () => {
      const page = await pdf.getPage(number);
      if (cancelled) return;
      const base = page.getViewport({ scale: 1 });
      let scale = (cssWidth / base.width) * Math.min(window.devicePixelRatio || 1, MAX_DPR);
      const pixels = base.width * scale * base.height * scale;
      if (pixels > MAX_CANVAS_PIXELS) scale *= Math.sqrt(MAX_CANVAS_PIXELS / pixels);
      const viewport = page.getViewport({ scale });
      const target = canvas.current;
      if (!target) return;
      target.width = Math.floor(viewport.width);
      target.height = Math.floor(viewport.height);
      task = page.render({ canvas: target, viewport });
      await task.promise.catch((error) => {
        if (error?.name !== "RenderingCancelledException") throw error;
      });
    })().catch(() => {});
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [near, pdf, number, cssWidth]);

  return (
    <div ref={holder} data-pdf-page={number} className="mx-auto bg-white shadow-sm" style={{ width: cssWidth, height }}>
      <canvas ref={canvas} aria-label={`Page ${number}`} className="block size-full" style={{ width: "100%", height: "100%" }} />
    </div>
  );
}

export function PdfCanvasViewer({ blob, allowDownload = false, onDownload }) {
  const scroller = useRef(null);
  const [root, setRoot] = useState(null);
  const [state, setState] = useState({ status: "loading", pdf: null, pages: 0, ratio: 1.414 });
  const [available, setAvailable] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [current, setCurrent] = useState(1);

  const attach = useCallback((node) => {
    scroller.current = node;
    setRoot(node);
  }, []);

  // Width of the reading area: pages are fitted to it, then scaled by the zoom.
  useEffect(() => {
    if (!root) return undefined;
    const measure = () => setAvailable(Math.max(0, root.clientWidth - 32));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    return () => observer.disconnect();
  }, [root]);

  useEffect(() => {
    let task;
    let cancelled = false;
    (async () => {
      try {
        const pdfjs = await loadPdfjs();
        const data = new Uint8Array(await blob.arrayBuffer());
        task = pdfjs.getDocument({ data, isEvalSupported: false, enableXfa: false });
        const pdf = await task.promise;
        const first = await pdf.getPage(1);
        const view = first.getViewport({ scale: 1 });
        if (!cancelled) setState({ status: "ready", pdf, pages: pdf.numPages, ratio: view.height / view.width });
      } catch (error) {
        if (!cancelled) setState({ status: error?.name === "PasswordException" ? "password" : "error", pdf: null, pages: 0, ratio: 1.414 });
      }
    })();
    return () => {
      cancelled = true;
      task?.destroy();
    };
  }, [blob]);

  const goTo = (page) => {
    const target = Math.min(Math.max(page, 1), state.pages);
    scroller.current?.querySelector(`[data-pdf-page="${target}"]`)?.scrollIntoView({ block: "start" });
    setCurrent(target);
  };

  // The current page is the last one whose top has passed the upper third of the reading area. (Not an
  // IntersectionObserver: that one also counts pages pre-loaded just outside the window.)
  const trackPage = useCallback((event) => {
    const area = event.currentTarget;
    const line = area.getBoundingClientRect().top + area.clientHeight / 3;
    let page = 1;
    for (const node of area.querySelectorAll("[data-pdf-page]")) {
      if (node.getBoundingClientRect().top <= line) page = Number(node.dataset.pdfPage);
      else break;
    }
    setCurrent(page);
  }, []);

  const cssWidth = Math.round(available * zoom);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-1 border-b border-border bg-background px-2 py-1.5" role="toolbar" aria-label="Document controls">
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Previous page" onClick={() => goTo(current - 1)} disabled={state.status !== "ready" || current <= 1}>
          <ChevronLeft />
        </Button>
        <span className="min-w-20 text-center text-xs tabular-nums" aria-live="polite">
          {state.status === "ready" ? `Page ${current} of ${state.pages}` : "—"}
        </span>
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Next page" onClick={() => goTo(current + 1)} disabled={state.status !== "ready" || current >= state.pages}>
          <ChevronRight />
        </Button>
        <span className="mx-1 h-4 w-px bg-border" aria-hidden />
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Zoom out" onClick={() => setZoom((z) => Math.max(MIN_ZOOM, +(z - ZOOM_STEP).toFixed(2)))} disabled={zoom <= MIN_ZOOM}>
          <Minus />
        </Button>
        <Button type="button" variant="ghost" size="sm" aria-label="Fit to width" onClick={() => setZoom(1)}>
          {Math.round(zoom * 100)}%
        </Button>
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Zoom in" onClick={() => setZoom((z) => Math.min(MAX_ZOOM, +(z + ZOOM_STEP).toFixed(2)))} disabled={zoom >= MAX_ZOOM}>
          <Plus />
        </Button>
        {allowDownload && (
          <Button type="button" variant="outline" size="sm" className="ml-auto" onClick={onDownload}>
            <Download />
            Download
          </Button>
        )}
      </div>

      <div ref={attach} data-pdf-scroll onScroll={trackPage} className="min-h-0 flex-1 overflow-auto bg-muted/60 p-4">
        {state.status === "loading" && (
          <p role="status" className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden />
            Opening the document…
          </p>
        )}
        {state.status === "error" && <p role="alert" className="py-16 text-center text-sm text-destructive">This PDF could not be opened. It may be damaged.</p>}
        {state.status === "password" && <p role="alert" className="py-16 text-center text-sm text-muted-foreground">This PDF is password-protected and cannot be previewed.</p>}
        {state.status === "ready" && (
          <div className="flex flex-col gap-3">
            {Array.from({ length: state.pages }, (_, i) => (
              <PdfPage key={i + 1} pdf={state.pdf} number={i + 1} cssWidth={cssWidth} ratio={state.ratio} root={root} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
