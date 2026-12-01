"use client";

import { useEffect, useMemo, useRef } from "react";
import { Camera, Trash2, UserRound } from "lucide-react";
import { notifyError } from "@/lib/notify";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { toSquareJpeg } from "./patient-photo-editor";

const ACCEPT = "image/jpeg,image/png,image/webp";

// The photo box of the registration / edit form (tab 3). The chosen picture is cropped to a square JPEG here and held in the form; it is
// uploaded right after the patient is saved (the patient has no id before that). `savedUrl` is the photo already on the record (edit form).
// `file`: the cropped File or null    `onFile(file | null)`    `canPhoto`: the user holds PATIENT.PHOTO.EDIT (the server checks again).
export function PatientPhotoField({ file, onFile, savedUrl = null, canPhoto }) {
  const inputRef = useRef(null);
  const preview = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => (preview ? () => URL.revokeObjectURL(preview) : undefined), [preview]);

  async function onPick(event) {
    const chosen = event.target.files?.[0];
    event.target.value = "";
    if (!chosen) return;
    try {
      onFile(await toSquareJpeg(chosen));
    } catch (error) {
      notifyError("Photo not added", error.message);
    }
  }

  const shown = preview ?? savedUrl;
  return (
    <Field className="gap-2">
      <FieldLabel className="text-xs">Photo</FieldLabel>
      <div className="flex items-center gap-4">
        <div className="flex size-24 shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted ring-2 ring-primary/20">
          {shown ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={shown} alt="Patient photo" className="size-full object-cover" />
          ) : (
            <UserRound className="size-10 text-muted-foreground" strokeWidth={1.25} aria-hidden="true" />
          )}
        </div>
        {canPhoto ? (
          <div className="flex flex-col gap-2">
            <input ref={inputRef} type="file" accept={ACCEPT} className="sr-only" tabIndex={-1} aria-label="Choose a patient photo" onChange={onPick} />
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => inputRef.current?.click()}>
                <Camera /> {shown ? "Change photo" : "Add photo"}
              </Button>
              {file && (
                <Button type="button" variant="ghost" size="sm" onClick={() => onFile(null)}>
                  <Trash2 /> Discard
                </Button>
              )}
            </div>
            <FieldDescription className="text-xs">JPG, PNG or WebP. It is cropped to a square and saved with the patient.</FieldDescription>
          </div>
        ) : (
          <FieldDescription className="text-xs">You do not have the right to add a patient photo.</FieldDescription>
        )}
      </div>
    </Field>
  );
}
