// File-type icons in their usual brand colours (PDF red, Excel green), so a download button is recognised at a glance. The colours are the
// brand colours of the file types, not theme colours, so they look the same in light and dark mode. Decorative: the button carries the label.

export function PdfIcon({ className = "size-5", ...props }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true" focusable="false" {...props}>
      <path d="M6 2h8l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z" fill="#E5252A" />
      <path d="M14 2l5 5h-3a2 2 0 0 1-2-2V2z" fill="#FFFFFF" fillOpacity="0.45" />
      <text x="11.5" y="17" textAnchor="middle" fontFamily="Arial, Helvetica, sans-serif" fontSize="6.2" fontWeight="700" fill="#FFFFFF">PDF</text>
    </svg>
  );
}

export function ExcelIcon({ className = "size-5", ...props }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true" focusable="false" {...props}>
      <path d="M6 2h8l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z" fill="#1D6F42" />
      <path d="M14 2l5 5h-3a2 2 0 0 1-2-2V2z" fill="#FFFFFF" fillOpacity="0.45" />
      <path d="M8.2 10.5h2.2l1.6 2.6 1.6-2.6h2.2l-2.7 4 2.7 4h-2.2L12 16.1l-1.6 2.4H8.2l2.7-4-2.7-4z" fill="#FFFFFF" />
    </svg>
  );
}
