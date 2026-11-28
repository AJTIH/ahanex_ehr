// The logo's petal mark on its own — for tight spots such as the sidebar header, where it still
// fits when the sidebar is collapsed to icons. Decorative: the adjacent text names the product.
export function BrandMark({ className = "h-5" }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src="/brand/tmch-logo.svg" alt="" aria-hidden="true" className={`w-auto ${className}`} />;
}

// Brand wordmark (mark + name). Its lettering is black, so the plain version only reads on a
// light surface. `adaptive` is for app chrome that follows the theme (topbars): light mode shows the original
// wordmark; dark mode shows tmc-logo-name-dark.svg — the same artwork with the lettering turned white and a
// transparent background. The signed-out pages and the login brand panel stay light and use the plain wordmark.
// `className` sets the height (e.g. "h-10").
export function BrandLogo({ className = "h-8", adaptive = false }) {
  const alt = "Ahanex";
  // eslint-disable-next-line @next/next/no-img-element
  const wordmark = <img src="/brand/tmc-logo-name.svg" alt={alt} className={`w-auto ${className}`} />;
  if (!adaptive) return wordmark;

  return (
    <>
      <span className="inline-flex dark:hidden">{wordmark}</span>
      <span className="hidden dark:inline-flex">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/tmc-logo-name-dark.svg" alt={alt} className={`w-auto ${className}`} />
      </span>
    </>
  );
}
