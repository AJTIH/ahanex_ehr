"use client";

import { useRef, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Camera, Trash2 } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyDeleted, notifyError, notifySaved } from "@/lib/notify";
import { Button } from "@/components/ui/button";

const SIZE = 512; // cropped to a square and downsized here, well under the 1 MB limit
const ACCEPT = "image/jpeg,image/png,image/webp";

// Centre-crops to a square and re-encodes as JPEG in the browser; the server still checks the real file type and size.
async function toSquareJpeg(file) {
  const bitmap = await createImageBitmap(file);
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = SIZE;
  canvas.height = SIZE;
  canvas.getContext("2d").drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, SIZE, SIZE);
  bitmap.close();
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
  if (!blob) throw new Error("This picture could not be read.");
  return new File([blob], "photo.jpg", { type: "image/jpeg" });
}

// A round photo with change / remove buttons, for any record whose photo is a plain upload (a doctor ...).
//   src          the picture's URL, or null when there is none (the placeholder shows)
//   placeholder  what to show without a picture
//   onUpload     (FormData with "photo") => Server Action result;  onRemove: () => Server Action result
//   noun         "doctor photo" ... for the toasts and button labels
// Without `canEdit` it is just the picture.
export function PhotoEditor({ src, alt, placeholder, canEdit = false, onUpload, onRemove, noun = "photo", className = "size-28" }) {
  const router = useRouter();
  const inputRef = useRef(null);
  const [pending, startTransition] = useTransition();

  function run(task, onDone, failure) {
    startTransition(async () => {
      try {
        await task();
        onDone();
        router.refresh();
      } catch (error) {
        notifyError(failure, error.message);
      }
    });
  }

  function onPick(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    run(
      async () => {
        const data = new FormData();
        data.set("photo", await toSquareJpeg(file));
        await unwrapAction(onUpload(data));
      },
      () => notifySaved({ entity: noun, isEdit: true }),
      "Photo not saved",
    );
  }

  return (
    <div className={`relative shrink-0 ${className}`}>
      <div className="flex size-full items-center justify-center overflow-hidden rounded-full bg-muted ring-2 ring-primary/20">
        {src ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={src} alt={alt} className="size-full object-cover" />
        ) : (
          placeholder
        )}
      </div>

      {canEdit && (
        <>
          <input ref={inputRef} type="file" accept={ACCEPT} className="sr-only" tabIndex={-1} aria-label={`Choose a ${noun}`} onChange={onPick} />
          <Button
            type="button"
            size="icon-sm"
            disabled={pending}
            onClick={() => inputRef.current?.click()}
            aria-label={src ? `Change ${noun}` : `Add ${noun}`}
            title={src ? `Change ${noun}` : `Add ${noun}`}
            className="absolute -right-1 -bottom-1 rounded-full shadow-md"
          >
            <Camera />
          </Button>
          {src && (
            <Button
              type="button"
              size="icon-sm"
              variant="secondary"
              disabled={pending}
              onClick={() =>
                run(() => unwrapAction(onRemove()), () => notifyDeleted({ entity: noun, verb: "removed" }), "Photo not removed")
              }
              aria-label={`Remove ${noun}`}
              title={`Remove ${noun}`}
              className="absolute -bottom-1 -left-1 rounded-full shadow-md"
            >
              <Trash2 />
            </Button>
          )}
        </>
      )}
    </div>
  );
}
