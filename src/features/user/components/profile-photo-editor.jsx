"use client";

import { useRef, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Camera, Trash2, UserRound } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyDeleted, notifyError, notifySaved } from "@/lib/notify";
import { removeProfilePhotoAction, uploadProfilePhotoAction } from "@/features/user/actions/profile-actions";
import { Button } from "@/components/ui/button";
import { MaleUserIcon } from "@/components/icons/male-user-icon";
import { FemaleUserIcon } from "@/components/icons/female-user-icon";

const SIZE = 512; // the picture is cropped to a square and downsized here, well under the 1 MB limit
const ACCEPT = "image/jpeg,image/png,image/webp";

// Centre-crops to a square and re-encodes as JPEG in the browser; the server still checks the real
// file type and size.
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

function PlaceholderPortrait({ gender }) {
  if (gender === "MALE") return <MaleUserIcon className="size-24 text-muted-foreground" />;
  if (gender === "FEMALE") return <FemaleUserIcon className="size-24 text-muted-foreground" />;
  return <UserRound className="size-16 text-muted-foreground" strokeWidth={1.25} aria-hidden="true" />;
}

// `version` is the stored file name (null when there is no picture); it changes on every upload so
// the browser never shows a stale image.
// `gender` (MALE / FEMALE / null) only chooses the placeholder shown while there is no picture.
export function ProfilePhotoEditor({ userId, version, gender }) {
  const router = useRouter();
  const inputRef = useRef(null);
  const [pending, startTransition] = useTransition();

  function run(task, onDone) {
    startTransition(async () => {
      try {
        await task();
        onDone();
        router.refresh();
      } catch (error) {
        notifyError("Picture not saved", error.message);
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
        await unwrapAction(uploadProfilePhotoAction(data));
      },
      () => notifySaved({ entity: "profile picture", isEdit: true }),
    );
  }

  function onRemove() {
    run(
      () => unwrapAction(removeProfilePhotoAction()),
      () => notifyDeleted({ entity: "profile picture", verb: "removed" }),
    );
  }

  return (
    <div className="relative size-36 shrink-0">
      <div className="flex size-full items-center justify-center overflow-hidden rounded-full bg-muted ring-2 ring-primary/20">
        {version ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={`/api/users/${userId}/photo?v=${version}`} alt="Your profile picture" className="size-full object-cover" />
        ) : (
          <PlaceholderPortrait gender={gender} />
        )}
      </div>

      <input ref={inputRef} type="file" accept={ACCEPT} className="sr-only" tabIndex={-1} onChange={onPick} />

      <Button
        type="button"
        size="icon"
        disabled={pending}
        onClick={() => inputRef.current?.click()}
        aria-label={version ? "Change picture" : "Add picture"}
        title={version ? "Change picture" : "Add picture"}
        className="absolute right-1 bottom-1 size-9 rounded-full shadow-md"
      >
        <Camera />
      </Button>

      {version && (
        <Button
          type="button"
          size="icon"
          variant="secondary"
          disabled={pending}
          onClick={onRemove}
          aria-label="Remove picture"
          title="Remove picture"
          className="absolute bottom-1 left-1 size-9 rounded-full shadow-md"
        >
          <Trash2 />
        </Button>
      )}
    </div>
  );
}
