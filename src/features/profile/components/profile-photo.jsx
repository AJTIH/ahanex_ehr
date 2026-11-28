"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Camera } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FileUpload } from "@/components/common/file-upload";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { PHOTO_EXTENSIONS, PHOTO_PURPOSE } from "@/features/profile/lib/profile-constants";
import { openPhotoAction, setPhotoAction } from "../actions/document-actions";

export const NOT_AN_IMAGE = "Choose a PNG, JPG or WebP picture.";
// Fast feedback only: the server checks the file's real type from its bytes and scans it.
export const photoProblem = (file) => (PHOTO_EXTENSIONS.includes(String(file?.name ?? "").split(".").pop().toLowerCase()) ? null : NOT_AN_IMAGE);

// The person's photo in the header. The picture is never linked by address: the page asks the server for a one-time link (it checks the
// right and writes an audit row), fetches the image into the browser and shows it from there. Without a photo, or while it loads, the
// initials show. `documentId` changes when the photo is replaced, which loads the new one.
export function ProfilePhoto({ personId, initials, documentId = null, canEdit = false, percent = null }) {
  const router = useRouter();
  const [src, setSrc] = useState(null);
  const [changing, setChanging] = useState(false);

  useEffect(() => {
    if (documentId === null || documentId === undefined) return undefined;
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
        if (!cancelled) setSrc(null); // the initials stay; a photo that will not load is not an error worth a toast
      }
    })();
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [personId, documentId]);

  async function attach(file) {
    try {
      await unwrapAction(setPhotoAction(personId, { fileId: file.id }));
      notifySaved({ entity: "photo", isEdit: true });
      setChanging(false);
      router.refresh();
    } catch (failure) {
      notifyError("Couldn't change the photo", failure.message);
    }
  }

  return (
    <div className="relative size-32 shrink-0 sm:size-40">
      {percent !== null && (
        <svg viewBox="0 0 100 100" className="absolute inset-0 size-full -rotate-90" aria-hidden="true">
          <circle cx="50" cy="50" r="46" fill="none" strokeWidth="4" className="stroke-muted" />
          <circle cx="50" cy="50" r="46" fill="none" strokeWidth="4" strokeLinecap="round" className="stroke-primary" strokeDasharray={`${(percent / 100) * 289} 289`} />
        </svg>
      )}
      <Avatar className="absolute inset-[9px] size-[calc(100%-18px)]">
        {documentId !== null && documentId !== undefined && src && <AvatarImage src={src} alt="" />}
        <AvatarFallback aria-hidden="true" className="bg-primary/10 text-4xl font-semibold text-primary sm:text-5xl">{initials}</AvatarFallback>
      </Avatar>
      {percent !== null && (
        <span className="absolute bottom-0 left-1/2 -translate-x-1/2 rounded-full border bg-card px-2 py-0.5 text-xs font-semibold text-primary shadow-xs" aria-hidden="true">
          {percent}%
        </span>
      )}
      {canEdit && (
        <>
          <Button type="button" size="icon-sm" variant="secondary" className="absolute top-0 right-0 rounded-full shadow-sm" aria-label="Change photo" onClick={() => setChanging(true)}>
            <Camera />
          </Button>
          <Dialog open={changing} onOpenChange={setChanging}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Change photo</DialogTitle>
                <DialogDescription>A PNG, JPG or WebP picture up to 5 MB. The old photo is kept but no longer shown.</DialogDescription>
              </DialogHeader>
              <FileUpload purpose={PHOTO_PURPOSE} accept=".png,.jpg,.jpeg,.webp" maxMb={5} label="Picture" validate={photoProblem} onUploaded={attach} />
            </DialogContent>
          </Dialog>
        </>
      )}
    </div>
  );
}
