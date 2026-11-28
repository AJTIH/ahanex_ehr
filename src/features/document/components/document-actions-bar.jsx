"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { Archive, ArchiveRestore, CheckCircle2, FilePlus2, Pencil } from "lucide-react";
import { addVersionSchema } from "@/features/document/validations/document-validation";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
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
import { SavingOverlay } from "@/components/common/saving-overlay";
import { addDocumentVersionAction, approveDocumentAction, setDocumentArchivedAction } from "../actions/document-actions";
import { DocumentFilesUploader } from "./document-files-uploader";

const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";

// The dialog for a new version: its files and a note on what changed. Rendered only while open, so it starts fresh.
function AddVersionDialog({ document, onClose }) {
  const router = useRouter();
  const online = useOnlineStatus();
  const [pending, startTransition] = useTransition();
  const [uploading, setUploading] = useState(false);
  const [submitError, setSubmitError] = useState(null);
  const {
    register,
    handleSubmit,
    setValue,
    formState: { errors },
  } = useForm({ resolver: zodResolver(addVersionSchema), defaultValues: { versionDate: "", changeNote: "", fileIds: [] } });

  function onSubmit(data) {
    setSubmitError(null);
    startTransition(async () => {
      try {
        const result = await unwrapAction(addDocumentVersionAction(document.id, data));
        notifySaved({ entity: "version", name: `Version ${result.versionNo} of ${document.document_no}`, isEdit: false });
        router.refresh();
        onClose();
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError("Couldn't add the version", message);
      }
    });
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <SavingOverlay show={pending} />
        <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>Add version {Number(document.current_version_no) + 1}</DialogTitle>
            <DialogDescription>The earlier versions stay as they are. Say what changed, then add the files of the new version.</DialogDescription>
          </DialogHeader>
          <Field className="gap-1" data-invalid={Boolean(errors.changeNote)}>
            <FieldLabel htmlFor="changeNote" className={`text-xs ${REQUIRED}`}>What changed</FieldLabel>
            <Textarea id="changeNote" rows={2} {...register("changeNote")} placeholder="For example: renewed for the new year" aria-invalid={Boolean(errors.changeNote)} />
            <FieldError className="text-xs" errors={[errors.changeNote]} />
          </Field>
          <Field className="gap-1 sm:max-w-48" data-invalid={Boolean(errors.versionDate)}>
            <FieldLabel htmlFor="versionDate" className="text-xs">Version date</FieldLabel>
            <Input id="versionDate" type="date" {...register("versionDate")} aria-invalid={Boolean(errors.versionDate)} />
            <FieldDescription className="text-xs">Leave blank for today.</FieldDescription>
            <FieldError className="text-xs" errors={[errors.versionDate]} />
          </Field>
          <DocumentFilesUploader invalid={Boolean(errors.fileIds)} onBusy={setUploading} onChange={(ids) => setValue("fileIds", ids, { shouldValidate: Boolean(errors.fileIds) })} />
          {errors.fileIds && <FieldError className="text-xs" errors={[errors.fileIds]} />}
          {submitError && (
            <p role="alert" className="text-sm text-destructive">
              {submitError}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending || uploading || !online}>
              {pending ? "Saving..." : uploading ? "Waiting for the files..." : "Add version"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// The buttons in the header of a document: add a version, edit details, archive or restore.
// canAdd / canEdit: the user's rights. The server checks them again on every action.
export function DocumentActionsBar({ document, canAdd, canEdit }) {
  const router = useRouter();
  const online = useOnlineStatus();
  const [pending, startTransition] = useTransition();
  const [versionOpen, setVersionOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [archiveError, setArchiveError] = useState(null);
  const archived = Boolean(Number(document.is_archived));

  function toggleArchive(event) {
    event.preventDefault(); // keep the dialog open until the action finishes, so a failure can be shown in it
    setArchiveError(null);
    startTransition(async () => {
      try {
        await unwrapAction(setDocumentArchivedAction(document.id, !archived));
        setConfirmOpen(false);
        notifySaved({ entity: "document", name: `${document.document_no} ${archived ? "restored" : "archived"}`, isEdit: true });
        router.refresh();
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setArchiveError(message);
        notifyError(archived ? "Couldn't restore the document" : "Couldn't archive the document", message);
      }
    });
  }

  function approve() {
    setArchiveError(null);
    startTransition(async () => {
      try {
        await unwrapAction(approveDocumentAction(document.id));
        notifySaved({ entity: "document", name: `${document.document_no} approved`, isEdit: true });
        router.refresh();
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setArchiveError(message);
        notifyError("Couldn't approve the document", message);
      }
    });
  }

  if (!canAdd && !canEdit) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {canEdit && !archived && document.status === "DRAFT" && (
        <Button type="button" onClick={approve} disabled={!online || pending}>
          <CheckCircle2 />
          Approve
        </Button>
      )}
      {archiveError && !confirmOpen && <p role="alert" className="w-full text-sm text-destructive">{archiveError}</p>}
      {canAdd && !archived && (
        <Button type="button" variant="outline" onClick={() => setVersionOpen(true)} disabled={!online}>
          <FilePlus2 />
          Add new version
        </Button>
      )}
      {canEdit && !archived && document.status === "DRAFT" && (
        <Button asChild variant="outline">
          <Link href={`/doc/documents/${document.id}/edit`}>
            <Pencil />
            Edit details
          </Link>
        </Button>
      )}
      {canEdit && (
        <Button type="button" variant="outline" onClick={() => setConfirmOpen(true)} disabled={!online}>
          {archived ? <ArchiveRestore /> : <Archive />}
          {archived ? "Restore" : "Archive"}
        </Button>
      )}

      {versionOpen && <AddVersionDialog document={document} onClose={() => setVersionOpen(false)} />}

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{archived ? `Restore ${document.document_no}?` : `Archive ${document.document_no}?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {archived
                ? "The document comes back into the normal list."
                : "The document leaves the normal list. Nothing is deleted: it stays under Archived with all its versions and can be restored."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {archiveError && <p role="alert" className="text-sm text-destructive">{archiveError}</p>}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={toggleArchive} disabled={pending}>{pending ? "Working..." : archived ? "Restore" : "Archive"}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
