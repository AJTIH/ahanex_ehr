"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Download, Eye, Trash2 } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyDeleted, notifyError } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { describeDocFileOtpAction, verifyDocFileOtpAction } from "@/features/document/actions/doc-step-up-actions";
import { DocCodeForm } from "@/features/document/components/doc-code-form";
import { deleteFileAction } from "../actions/file-actions";
import { FileViewerDialog } from "./file-viewer-dialog";

// There is no link to a file anywhere on the page. Opening or downloading asks the server first (which checks the
// permission and writes an audit row), receives a link that works once for 60 seconds, fetches the file into a
// blob and only then shows or saves it.
async function fetchFile(id, mode) {
  const access = await fetch(`/api/files/${id}/access?mode=${mode}`, { method: "POST" });
  const granted = await access.json();
  if (!granted.success) throw Object.assign(new Error(granted.message ?? "You cannot open this file."), { code: granted.code });
  const download = await fetch(granted.data.url, { cache: "no-store" });
  if (!download.ok) throw new Error((await download.json().catch(() => null))?.message ?? "The file could not be opened.");
  return { blob: await download.blob(), info: granted.data };
}

// allow: { view, download, delete } from Settings -> File storage. Hiding a button is only a convenience — the server
// refuses a switched-off action on every request.
export function StoredFileActions({ file, viewerName, allow = { view: true, download: true, delete: true } }) {
  const router = useRouter();
  const online = useOnlineStatus();
  const [pending, startTransition] = useTransition();
  const [busy, setBusy] = useState(false);
  const [viewer, setViewer] = useState(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleteError, setDeleteError] = useState(null);
  const [codePrompt, setCodePrompt] = useState(null); // a secure document asks for a one-time code on every open

  const viewOnly = file.sensitivity === "VIEW_ONLY";
  // The viewer draws images and PDFs (PDFs page by page, with no browser toolbar), so view-only PDFs can be shown too.
  const canPreview = allow.view && (file.mime_type.startsWith("image/") || file.mime_type === "application/pdf");
  const canDownload = allow.download && !viewOnly;

  async function open(mode) {
    setBusy(true);
    try {
      const { blob, info } = await fetchFile(file.id, mode);
      if (mode === "view") {
        setViewer({ blob, info });
      } else {
        const href = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = href;
        link.download = info.name;
        link.click();
        setTimeout(() => URL.revokeObjectURL(href), 0);
      }
    } catch (error) {
      if (error.code === "DOC_FILE_OTP_REQUIRED") await askForCode(mode);
      else notifyError("Couldn't open the file", error.message);
    } finally {
      setBusy(false);
    }
  }

  async function askForCode(mode) {
    try {
      const info = await unwrapAction(describeDocFileOtpAction(file.id));
      setCodePrompt({ mode, info });
    } catch (error) {
      notifyError("Couldn't ask for a code", error.message);
    }
  }

  async function submitCode(code) {
    await unwrapAction(verifyDocFileOtpAction({ fileId: file.id, code }));
    const { mode } = codePrompt;
    setCodePrompt(null);
    await open(mode); // the code is used up by this open
  }

  function remove(event) {
    event.preventDefault(); // keep the dialog open until the action finishes, so a failure can be shown in it
    setDeleteError(null);
    startTransition(async () => {
      try {
        await unwrapAction(deleteFileAction(file.id));
        setConfirmOpen(false);
        notifyDeleted({ entity: "file", name: file.original_name });
        router.refresh();
      } catch (error) {
        setDeleteError(error.message);
        notifyError("Couldn't delete the file", error.message);
      }
    });
  }

  return (
    <div className="flex justify-end gap-1">
      {canPreview && (
        <Button type="button" variant="ghost" size="icon-sm" aria-label={`View ${file.original_name}`} disabled={busy || !online} onClick={() => open("view")}>
          <Eye />
        </Button>
      )}
      {canDownload && (
        <Button type="button" variant="ghost" size="icon-sm" aria-label={`Download ${file.original_name}`} disabled={busy || !online} onClick={() => open("download")}>
          <Download />
        </Button>
      )}
      {allow.delete && (
        <Button type="button" variant="ghost" size="icon-sm" aria-label={`Delete ${file.original_name}`} disabled={!online} onClick={() => setConfirmOpen(true)}>
          <Trash2 />
        </Button>
      )}

      <FileViewerDialog
        open={Boolean(viewer)}
        onOpenChange={(next) => !next && setViewer(null)}
        blob={viewer?.blob ?? null}
        name={file.original_name}
        mime={file.mime_type}
        viewerName={viewerName}
        viewOnly={viewOnly}
        allowDownload={canDownload}
        allowPrint={Boolean(viewer?.info?.canPrint)}
        watermarkLines={viewer?.info?.watermark ?? null}
        onDownload={() => open("download")}
      />

      <Dialog open={Boolean(codePrompt)} onOpenChange={(next) => !next && setCodePrompt(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Secure document</DialogTitle>
            <DialogDescription>Enter a one-time code to open {file.original_name}. A new code is needed each time it is opened.</DialogDescription>
          </DialogHeader>
          {codePrompt && <DocCodeForm {...codePrompt.info} purpose="DOC_FILE" fileId={file.id} submitLabel="Open file" onSubmit={submitCode} />}
        </DialogContent>
      </Dialog>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {file.original_name}?</AlertDialogTitle>
            <AlertDialogDescription>
              The encrypted file is removed from the storage server. The audit trail keeps a record that it existed.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {deleteError && <p role="alert" className="text-sm text-destructive">{deleteError}</p>}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={remove} disabled={pending}>{pending ? "Deleting..." : "Delete"}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
