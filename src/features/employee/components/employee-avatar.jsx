"use client";

import { useEffect, useState } from "react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { unwrapAction } from "@/lib/action-result";
import { openPhotoAction } from "@/features/profile/actions/document-actions";

export const initialsOf = (name) =>
  String(name ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join("");

// A small round photo for a table row. Like the profile header, the picture is never linked by address: when `canOpen` and the person has a
// photo, the server is asked for a one-time link (it checks the right and audits), the image is fetched into the browser and shown from
// there. Without a photo, without the right, or while it loads, the initials show.
export function EmployeeAvatar({ personId, name, documentId = null, canOpen = false }) {
  const [src, setSrc] = useState(null);

  useEffect(() => {
    if (!canOpen || documentId === null || documentId === undefined) return undefined;
    let cancelled = false;
    let url = null;
    (async () => {
      try {
        const info = await unwrapAction(openPhotoAction(personId));
        const response = await fetch(info.url, { cache: "no-store" });
        if (!response.ok) throw new Error("The photo could not be opened.");
        const blob = await response.blob();
        if (cancelled) return;
        url = URL.createObjectURL(new Blob([blob], { type: info.mime }));
        setSrc(url);
      } catch {
        if (!cancelled) setSrc(null); // the initials stay
      }
    })();
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [personId, documentId, canOpen]);

  return (
    <Avatar className="size-8">
      {src && <AvatarImage src={src} alt="" />}
      <AvatarFallback aria-hidden="true" className="bg-primary/10 text-xs font-semibold text-primary">{initialsOf(name)}</AvatarFallback>
    </Avatar>
  );
}
