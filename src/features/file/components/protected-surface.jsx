"use client";

import { useEffect } from "react";

// Wraps whatever the viewer shows and takes away the easy ways of copying it out: right-click, drag, selection,
// copy / cut, and the keyboard shortcuts for Save, Print, Copy, Select-all and View-source. Printing yields a blank
// page. This is a deterrent, not DRM: a screenshot or a photo of the screen cannot be prevented by any web page,
// which is why every view is also watermarked and audited.

const BLOCKED_KEYS = new Set(["s", "p", "c", "x", "a", "u"]);

const printStyle = `@media print { body * { visibility: hidden !important; } body::before { visibility: visible !important; content: "Printing is disabled for this file."; display: block; padding: 2rem; font: 16px sans-serif; } }`;

// allowPrint: the user holds the separate print right (Doc -> Document rights), so Ctrl+P and the print dialog work; what
// prints is the page as shown, watermark included. Save, copy and the rest stay blocked.
export function ProtectedSurface({ children, className = "", onBlockedAttempt, allowPrint = false }) {
  // While the viewer is open, the whole page behind the modal is covered, so these apply window-wide.
  useEffect(() => {
    const stop = (event) => {
      event.preventDefault();
      onBlockedAttempt?.(event.type);
    };
    const onKey = (event) => {
      const withCommand = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      if ((withCommand && BLOCKED_KEYS.has(key) && !(allowPrint && key === "p")) || event.key === "PrintScreen") {
        event.preventDefault();
        event.stopPropagation();
        onBlockedAttempt?.(`key:${event.key}`);
      }
    };
    window.addEventListener("contextmenu", stop, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("contextmenu", stop, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [onBlockedAttempt, allowPrint]);

  return (
    <div
      data-protected-surface
      className={`select-none [-webkit-touch-callout:none] ${className}`}
      onContextMenu={(event) => event.preventDefault()}
      onDragStart={(event) => event.preventDefault()}
      onCopy={(event) => event.preventDefault()}
      onCut={(event) => event.preventDefault()}
      onSelectCapture={(event) => event.preventDefault()}
    >
      {!allowPrint && <style>{printStyle}</style>}
      {children}
    </div>
  );
}
