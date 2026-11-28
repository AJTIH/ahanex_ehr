// Faint, oversized brand mark used as the one bespoke visual on system-state pages (404, error,
// loading) — identity even when something's wrong, instead of a generic icon-library glyph.
export function BrandMotif({ size = 320, side = "right", className = "" }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- static brand SVG; no optimisation needed
    <img
      src="/brand/tmch-logo.svg"
      alt=""
      aria-hidden="true"
      width={size}
      height={size}
      className={`pointer-events-none absolute object-contain top-1/2 -translate-y-1/2 opacity-[0.06] grayscale select-none dark:opacity-[0.1] ${
        side === "right" ? "right-0 translate-x-1/4" : "left-0 -translate-x-1/4 -scale-x-100"
      } ${className}`}
    />
  );
}
