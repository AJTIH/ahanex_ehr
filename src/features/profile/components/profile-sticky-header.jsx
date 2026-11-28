"use client";

import { useEffect, useRef } from "react";

// Keeps the profile's top card in view while the sections underneath scroll (from the large breakpoint up; on a phone it scrolls away with the
// page so the form keeps the whole screen). The page area has 24px of padding and a pinned element sticks BELOW that padding, so it pins 24px higher (-top-6) and extends 24px above its card (pt-6): nothing scrolls into view between the top bar and the card. It publishes its own height as --profile-header-h on the page root (the element marked
// data-profile-root) so the Quick links can stick right under it and the section anchors can scroll clear of it.
export function ProfileStickyHeader({ children }) {
  const ref = useRef(null);

  useEffect(() => {
    const element = ref.current;
    const root = element?.closest("[data-profile-root]");
    if (!element || !root) return undefined;
    const publish = () => root.style.setProperty("--profile-header-h", `${element.offsetHeight}px`);
    publish();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(publish);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={ref} className="z-20 bg-background pb-5 lg:sticky lg:-top-6 lg:-mt-6 lg:-mb-5 lg:pt-6">
      {children}
    </div>
  );
}
