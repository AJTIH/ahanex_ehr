"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Eye, FileText, Paperclip, Plus, Trash2, X } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyDeleted, notifyError } from "@/lib/notify";
import { FileUpload } from "@/components/common/file-upload";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { FileViewerDialog } from "@/features/file/components/file-viewer-dialog";
import { MAX_NEW_DOCUMENTS, PATIENT_DOCUMENT_LABELS, PATIENT_DOCUMENT_PURPOSE, PATIENT_DOCUMENT_TYPES } from "../constants/patient-constants";
import { openPatientDocumentAction, removePatientDocumentAction } from "../actions/patient-actions";

const ACCEPT = ".pdf,.png,.jpg,.jpeg,.webp";
const sizeOf = (bytes) => (bytes == null ? "" : bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`);
const nameOf = (file) => file.original_name ?? file.name ?? "Document";

// The link is asked for on the server first (right, the patient's campus, an audit row), then fetched into a blob: there is no address of a
// file anywhere on the page. A saved document goes through the patient service; a file uploaded in this form (not attached yet) asks the file
// engine directly, which checks the same right.
async function fetchBlob(info) {
  const response = await fetch(info.url, { cache: "no-store" });
  if (!response.ok) throw new Error((await response.json().catch(() => null))?.message ?? "The file could not be opened.");
  return { blob: await response.blob(), info };
}
async function fetchSaved(patientId, row) {
  return fetchBlob(await unwrapAction(openPatientDocumentAction(patientId, row.id, "view")));
}
async function fetchUploaded(fileId) {
  const response = await fetch(`/api/files/${fileId}/access?mode=view`, { method: "POST", cache: "no-store" });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body?.success) throw new Error(body?.message ?? "The file could not be opened.");
  return fetchBlob(body.data);
}

// A file chosen in this form, waiting for the save: its name, an optional title and a remove button.
function PendingFile({ doc, onTitle, onRemove, onView, viewing }) {
  return (
    <li className="grid gap-2 rounded-md border bg-muted/20 p-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
      <div className="flex min-w-0 flex-col">
        <span className="text-xs text-muted-foreground">File ready</span>
        <span className="truncate text-sm font-medium">{doc.name}</span>
      </div>
      <Field className="gap-1">
        <FieldLabel htmlFor={`doc-title-${doc.fileId}`} className="text-xs">Title (optional)</FieldLabel>
        <Input id={`doc-title-${doc.fileId}`} value={doc.title ?? ""} maxLength={150} autoComplete="off" onChange={(e) => onTitle(e.target.value)} />
      </Field>
      <div className="flex items-center gap-1">
        <Button type="button" variant="ghost" size="icon" title="View" aria-label={`View ${doc.name}`} disabled={viewing} onClick={onView}>
          <Eye />
        </Button>
        <Button type="button" variant="ghost" size="icon" title="Do not attach" aria-label={`Do not attach ${doc.name}`} onClick={onRemove}>
          <X />
        </Button>
      </div>
    </li>
  );
}

// Tab 3 of the patient form.
//   1. "Documents": the list of document types (ID proof, address proof, referral letter, previous report, other). Each row shows what is on file and
//      what is waiting for this save, with its own Upload button.
//   2. "Reference documents": a separate section; its files are saved with the visit the registration books (registration form only).
//   patientId / saved: the patient and the result of patientDocumentService.list (null while registering, or without the View right)
//   documents / onChange: files uploaded in this form, [{ fileId, name, docType, title }]
//   referenceDocuments / onReferenceChange: [{ fileId, name, title }]; `allowReference` turns the section on (a new registration books a visit)
//   canAdd: the user holds PATIENT.DOCUMENT.ADD (the server checks again)
export function PatientDocumentsPanel({ patientId = null, saved = null, documents, onChange, referenceDocuments = [], onReferenceChange, allowReference = false, canAdd, viewerName = "" }) {
  const router = useRouter();
  const [opening, setOpening] = useState(null); // the row or file being fetched for the viewer
  const [viewer, setViewer] = useState(null); // { blob, info } shown in the file viewer
  const [removing, setRemoving] = useState(null);
  const [uploadingType, setUploadingType] = useState(null); // the row whose upload box is open: a document type, or "REFERENCE"
  const [pending, startTransition] = useTransition();

  const total = documents.length + referenceDocuments.length;
  const savedRows = saved?.canView ? saved.documents : [];
  const savedOf = (type) => savedRows.filter((row) => row.docType === type);
  const savedReference = savedRows.filter((row) => row.docType === "REFERENCE");

  async function view(key, load) {
    setOpening(key);
    try {
      setViewer(await load());
    } catch (error) {
      notifyError("Couldn't open the file", error.message);
    } finally {
      setOpening(null);
    }
  }
  const open = (row) => view(`saved-${row.id}`, () => fetchSaved(patientId, row));
  const openUploaded = (doc) => view(`file-${doc.fileId}`, () => fetchUploaded(doc.fileId));

  function confirmRemove() {
    const row = removing;
    startTransition(async () => {
      try {
        await unwrapAction(removePatientDocumentAction(patientId, row.id));
        notifyDeleted({ entity: "document", name: PATIENT_DOCUMENT_LABELS[row.docType], verb: "removed" });
        setRemoving(null);
        router.refresh();
      } catch (error) {
        notifyError("Couldn't remove the document", error.message);
      }
    });
  }

  const savedItem = (row) => (
    <li key={row.id} className="flex items-center gap-3 px-3 py-2">
      <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm font-medium">{row.title || row.fileName || "Document"}</span>
        <span className="truncate text-xs text-muted-foreground">
          {row.fileName ?? ""}
          {row.sizeBytes ? ` · ${sizeOf(row.sizeBytes)}` : ""}
          {row.visitNo ? ` · visit ${row.visitNo}` : ""}
        </span>
      </div>
      <Button type="button" variant="ghost" size="icon" title="Open" aria-label={`Open ${row.title || row.fileName || "document"}`} disabled={opening === `saved-${row.id}`} onClick={() => open(row)}>
        <Eye />
      </Button>
      {saved?.canAdd && (
        <Button type="button" variant="ghost" size="icon" title="Remove" aria-label={`Remove ${row.title || row.fileName || "document"}`} className="text-destructive hover:text-destructive" onClick={() => setRemoving(row)}>
          <Trash2 />
        </Button>
      )}
    </li>
  );

  const uploadBox = (type, onUploaded) =>
    uploadingType === type && (
      <div className="border-t bg-muted/10 p-3">
        <FileUpload
          key={`${type}-${total}`}
          purpose={PATIENT_DOCUMENT_PURPOSE}
          accept={ACCEPT}
          maxMb={10}
          label="Choose a PDF or an image"
          onUploaded={(file) => {
            onUploaded(file);
            setUploadingType(null);
          }}
        />
      </div>
    );

  const canAttachMore = total < MAX_NEW_DOCUMENTS;
  const addButton = (type) => (
    <Button type="button" variant="outline" size="sm" disabled={!canAttachMore} onClick={() => setUploadingType(uploadingType === type ? null : type)}>
      <Plus /> Upload
    </Button>
  );

  if (!canAdd && savedRows.length === 0) {
    return <p className="text-sm text-muted-foreground sm:col-span-2 lg:col-span-3">You do not have the right to upload patient documents.</p>;
  }

  return (
    <div className="flex flex-col gap-6 sm:col-span-2 lg:col-span-3">
      <section aria-label="Documents" className="flex flex-col gap-2">
        <h3 className="text-sm font-medium">Documents</h3>
        <ul className="flex flex-col divide-y rounded-md border">
          {PATIENT_DOCUMENT_TYPES.map((type) => {
            const onFile = savedOf(type.value);
            const waiting = documents.map((doc, index) => ({ doc, index })).filter(({ doc }) => doc.docType === type.value);
            const has = onFile.length + waiting.length > 0;
            return (
              <li key={type.value} className="flex flex-col">
                <div className="flex items-center gap-3 px-3 py-2">
                  {has ? <CheckCircle2 className="size-4 shrink-0 text-chart-2" aria-hidden="true" /> : <Paperclip className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
                  <span className="flex-1 text-sm font-medium">{type.label}</span>
                  <Badge variant="outline" className="border-transparent bg-muted text-muted-foreground">
                    {has ? `${onFile.length + waiting.length} ${onFile.length + waiting.length === 1 ? "file" : "files"}` : "Not uploaded"}
                  </Badge>
                  {canAdd && addButton(type.value)}
                </div>
                {onFile.length > 0 && <ul className="flex flex-col divide-y border-t bg-muted/10">{onFile.map(savedItem)}</ul>}
                {waiting.length > 0 && (
                  <ul className="flex flex-col gap-2 border-t bg-muted/10 p-3">
                    {waiting.map(({ doc, index }) => (
                      <PendingFile
                        key={doc.fileId}
                        doc={doc}
                        onView={() => openUploaded(doc)}
                        viewing={opening === `file-${doc.fileId}`}
                        onTitle={(title) => onChange(documents.map((d, i) => (i === index ? { ...d, title } : d)))}
                        onRemove={() => onChange(documents.filter((_, i) => i !== index))}
                      />
                    ))}
                  </ul>
                )}
                {canAdd && uploadBox(type.value, (file) => onChange([...documents, { fileId: file.id, name: nameOf(file), docType: type.value, title: "" }]))}
              </li>
            );
          })}
        </ul>
        {!canAttachMore && <p className="text-xs text-muted-foreground">At most {MAX_NEW_DOCUMENTS} files can be attached with one save.</p>}
      </section>

      {(allowReference || savedReference.length > 0) && (
        <section aria-label="Reference documents" className="flex flex-col gap-2">
          <div className="flex items-center gap-3">
            <h3 className="text-sm font-medium">Reference documents</h3>
            <Badge variant="outline" className="shrink-0 text-muted-foreground">Optional</Badge>
          </div>
          <p className="text-xs text-muted-foreground">Papers brought for this visit. They are saved with the visit number, not as the patient&apos;s own documents.</p>
          <div className="flex flex-col rounded-md border">
            {savedReference.length > 0 && <ul className="flex flex-col divide-y">{savedReference.map(savedItem)}</ul>}
            {referenceDocuments.length > 0 && (
              <ul className={`flex flex-col gap-2 bg-muted/10 p-3 ${savedReference.length > 0 ? "border-t" : ""}`}>
                {referenceDocuments.map((doc, index) => (
                  <PendingFile
                    key={doc.fileId}
                    doc={doc}
                    onView={() => openUploaded(doc)}
                    viewing={opening === `file-${doc.fileId}`}
                    onTitle={(title) => onReferenceChange(referenceDocuments.map((d, i) => (i === index ? { ...d, title } : d)))}
                    onRemove={() => onReferenceChange(referenceDocuments.filter((_, i) => i !== index))}
                  />
                ))}
              </ul>
            )}
            {allowReference && canAdd && (
              <>
                <div className={`flex items-center gap-3 px-3 py-2 ${savedReference.length + referenceDocuments.length > 0 ? "border-t" : ""}`}>
                  <span className="flex-1 text-sm text-muted-foreground">{referenceDocuments.length === 0 ? "No reference document added." : `${referenceDocuments.length} added.`}</span>
                  {addButton("REFERENCE")}
                </div>
                {uploadBox("REFERENCE", (file) => onReferenceChange([...referenceDocuments, { fileId: file.id, name: nameOf(file), title: "" }]))}
              </>
            )}
          </div>
        </section>
      )}

      {!canAdd && <p className="text-sm text-muted-foreground">You do not have the right to upload patient documents.</p>}

      <AlertDialog open={Boolean(removing)} onOpenChange={(open) => !pending && !open && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove this document?</AlertDialogTitle>
            <AlertDialogDescription>It is hidden from the patient&apos;s record. The file itself is kept by the file engine and the removal is recorded.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Keep it</AlertDialogCancel>
            <AlertDialogAction variant="destructive" disabled={pending} onClick={(event) => { event.preventDefault(); confirmRemove(); }}>
              {pending ? "Removing..." : "Remove"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <FileViewerDialog
        open={Boolean(viewer)}
        onOpenChange={(next) => !next && setViewer(null)}
        blob={viewer?.blob ?? null}
        name={viewer?.info?.name ?? ""}
        mime={viewer?.info?.mime ?? ""}
        viewerName={viewerName}
        viewOnly={Boolean(viewer?.info?.viewOnly)}
        watermarkLines={viewer?.info?.watermark ?? null}
      />
    </div>
  );
}
