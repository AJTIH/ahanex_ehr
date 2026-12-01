"use client";

import { useRef, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Camera, Trash2, UserRound } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyDeleted, notifyError, notifySaved } from "@/lib/notify";
import { Button } from "@/components/ui/button";
import { MaleUserIcon } from "@/components/icons/male-user-icon";
import { FemaleUserIcon } from "@/components/icons/female-user-icon";
import { removePatientPhotoAction, uploadPatientPhotoAction } from "../actions/patient-actions";

const SIZE = 512; // cropped to a square and downsized here, well under the 1 MB limit
const ACCEPT = "image/jpeg,image/png,image/webp";

// Centre-crops to a square and re-encodes as JPEG in the browser; the server still checks the real file type and size.
export async function toSquareJpeg(file) {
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

function Portrait({ gender }) {
  if (gender === "MALE") return <MaleUserIcon className="size-12 text-muted-foreground" />;
  if (gender === "FEMALE") return <FemaleUserIcon className="size-12 text-muted-foreground" />;
  return <UserRound className="size-9 text-muted-foreground" strokeWidth={1.25} aria-hidden="true" />;
}

// The patient's photograph on the record header. `version` is the stored file name (null when there is none); it changes on every
// upload so the browser never shows a stale picture. Without `canEdit` it is just the picture (or the placeholder).
export function PatientPhotoEditor({ patientId, version, gender, canEdit }) {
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
        await unwrapAction(uploadPatientPhotoAction(patientId, data));
      },
      () => notifySaved({ entity: "patient photo", isEdit: true }),
      "Photo not saved",
    );
  }

  function onRemove() {
    run(
      () => unwrapAction(removePatientPhotoAction(patientId)),
      () => notifyDeleted({ entity: "patient photo", verb: "removed" }),
      "Photo not removed",
    );
  }

  return (
    <div className="relative size-20 shrink-0">
      <div className="flex size-full items-center justify-center overflow-hidden rounded-full bg-muted ring-2 ring-primary/20">
        {version ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={`/api/patients/${patientId}/photo?v=${version}`} alt="Patient photo" className="size-full object-cover" />
        ) : (
          <Portrait gender={gender} />
        )}
      </div>

      {canEdit && (
        <>
          <input ref={inputRef} type="file" accept={ACCEPT} className="sr-only" tabIndex={-1} aria-label="Choose a patient photo" onChange={onPick} />
          <Button
            type="button"
            size="icon-sm"
            disabled={pending}
            onClick={() => inputRef.current?.click()}
            aria-label={version ? "Change photo" : "Add photo"}
            title={version ? "Change photo" : "Add photo"}
            className="absolute -right-1 -bottom-1 rounded-full shadow-md"
          >
            <Camera />
          </Button>
          {version && (
            <Button
              type="button"
              size="icon-sm"
              variant="secondary"
              disabled={pending}
              onClick={onRemove}
              aria-label="Remove photo"
              title="Remove photo"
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
