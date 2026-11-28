"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Eye, Upload } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FileUpload } from "@/components/common/file-upload";
import { openSignatureAction, setSignatureAction } from "@/features/approval/actions/signature-actions";

export const SIGNATURE_EXTENSIONS = ["png", "jpg", "jpeg", "webp"];
export const NOT_AN_IMAGE = "Choose a PNG, JPG or WebP picture of the signature.";
// Fast feedback only: the server checks the real type from the file's bytes and scans it.
export const signatureProblem = (file) => (SIGNATURE_EXTENSIONS.includes(String(file?.name ?? "").split(".").pop().toLowerCase()) ? null : NOT_AN_IMAGE);

// The picture is never linked by address: a one-time link is asked for (the engine checks the right), the image is fetched into the browser and shown from there.
function ViewDialog({ person, open, onOpenChange }) {
  const [src, setSrc] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    let url = null;
    (async () => {
      try {
        const info = await unwrapAction(openSignatureAction(person.userId));
        const response = await fetch(info.url, { cache: "no-store" });
        if (!response.ok) throw new Error("The signature could not be opened.");
        const blob = await response.blob();
        if (cancelled) return;
        url = URL.createObjectURL(new Blob([blob], { type: info.mime }));
        setSrc(url);
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [open, person.userId]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Signature of {person.name}</DialogTitle>
          <DialogDescription>Opened through a one-time link; the view is recorded.</DialogDescription>
        </DialogHeader>
        <div className="flex min-h-32 items-center justify-center rounded-md border bg-white p-3">
          {src ? (
            // eslint-disable-next-line @next/next/no-img-element -- a blob URL made in the browser from the one-time link; next/image cannot optimise it
            <img src={src} alt={`Signature of ${person.name}`} className="max-h-40 object-contain" />
          ) : (
            <span className="text-sm text-muted-foreground">{failed ? "The signature could not be opened." : "Loading..."}</span>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function UploadDialog({ person, open, onOpenChange }) {
  const router = useRouter();
  async function attach(file) {
    try {
      await unwrapAction(setSignatureAction(person.userId, { fileId: file.id }));
      notifySaved({ entity: "signature", name: person.name, isEdit: person.hasSignature });
      onOpenChange(false);
      router.refresh();
    } catch (failure) {
      notifyError("Couldn't save the signature", failure?.message ?? "Try again.");
    }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{person.hasSignature ? "Replace" : "Add"} the signature of {person.name}</DialogTitle>
          <DialogDescription>A clear picture of the signature on a plain background (PNG, JPG or WebP, up to 2 MB). The old one is kept in the history.</DialogDescription>
        </DialogHeader>
        <FileUpload purpose="APPROVAL_SIGNATURE" accept=".png,.jpg,.jpeg,.webp" maxMb={2} label="Signature picture" onUploaded={attach} validate={signatureProblem} />
      </DialogContent>
    </Dialog>
  );
}

// People with their signature status (signatureService.list()). `canEdit` = APPROVAL_SIGNATURE.EDIT.
export function SignaturesBoard({ items, canEdit }) {
  const [viewing, setViewing] = useState(null);
  const [uploading, setUploading] = useState(null);
  if (items.length === 0) return <p className="py-6 text-center text-sm text-muted-foreground">No people match.</p>;
  return (
    <>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Person</TableHead>
            <TableHead>Signature</TableHead>
            <TableHead className="text-right"><span className="sr-only">Actions</span></TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((p) => (
            <TableRow key={p.userId}>
              <TableCell>
                <span className="font-medium">{p.name}</span>
                <span className="block text-xs text-muted-foreground">{p.username}</span>
              </TableCell>
              <TableCell>
                {p.hasSignature ? <Badge variant="outline" className="border-transparent bg-chart-2/15 text-chart-2">On file</Badge> : <Badge variant="outline" className="border-transparent bg-muted text-muted-foreground">None</Badge>}
              </TableCell>
              <TableCell className="text-right">
                <div className="flex justify-end gap-1">
                  {p.hasSignature && (
                    <Button type="button" variant="ghost" size="sm" aria-label={`View the signature of ${p.name}`} onClick={() => setViewing(p)}>
                      <Eye />
                      View
                    </Button>
                  )}
                  {canEdit && (
                    <Button type="button" variant="outline" size="sm" aria-label={`${p.hasSignature ? "Replace" : "Add"} the signature of ${p.name}`} onClick={() => setUploading(p)}>
                      <Upload />
                      {p.hasSignature ? "Replace" : "Add"}
                    </Button>
                  )}
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {viewing && <ViewDialog person={viewing} open onOpenChange={(open) => !open && setViewing(null)} />}
      {uploading && <UploadDialog person={uploading} open onOpenChange={(open) => !open && setUploading(null)} />}
    </>
  );
}
