"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { notifySaved } from "@/lib/notify";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { FileUpload } from "@/components/common/file-upload";

export function FileStorageUploader({ purpose, accept, maxMb }) {
  const router = useRouter();
  const [viewOnly, setViewOnly] = useState(false);
  return (
    <div className="flex flex-col gap-3">
      <FileUpload
        purpose={purpose}
        accept={accept}
        maxMb={maxMb}
        label="Test file"
        query={viewOnly ? { sensitivity: "VIEW_ONLY" } : {}}
        onUploaded={(file) => {
          notifySaved({ entity: "file", name: file.name });
          router.refresh();
        }}
      />
      <Field orientation="horizontal" className="items-start gap-2">
        <Checkbox id="upload-view-only" checked={viewOnly} onCheckedChange={(checked) => setViewOnly(checked === true)} />
        <div className="flex flex-col gap-0.5">
          <FieldLabel htmlFor="upload-view-only" className="text-xs font-normal">View only</FieldLabel>
          <FieldDescription className="text-xs">No download, save or print: the file can only be looked at in the viewer.</FieldDescription>
        </div>
      </Field>
    </div>
  );
}
