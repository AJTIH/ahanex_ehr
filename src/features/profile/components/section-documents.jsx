"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Download, Eye, Lock, Plus, Trash2 } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { FileUpload } from "@/components/common/file-upload";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { unwrapAction } from "@/lib/action-result";
import { notifyDeleted, notifyError, notifySaved } from "@/lib/notify";
import { FileViewerDialog } from "@/features/file/components/file-viewer-dialog";
import { DOCUMENT_KINDS, DOCUMENT_KIND_LABELS, PURPOSE_OF_KIND } from "@/features/profile/lib/profile-constants";
import { addDocumentSchema } from "@/features/profile/validations/document-validation";
import { addDocumentAction, deactivateDocumentAction, openDocumentAction } from "../actions/document-actions";
import { ChoiceField } from "./profile-fields";
import { SectionHeading, SectionIcon } from "./section-heading";

const ACCEPT = ".pdf,.png,.jpg,.jpeg,.webp,.docx";
const sizeOf = (bytes) => (bytes === null || bytes === undefined ? "-" : bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`);
const previewable = (row) => row.mimeType === "application/pdf" || String(row.mimeType ?? "").startsWith("image/");

// The link is asked for on the server first (right, the person's scope, both keys for an ID proof, an audit row), then fetched into a blob:
// there is no address of a file anywhere on the page.
async function fetchDocument(personId, row, mode) {
  const info = await unwrapAction(openDocumentAction(personId, row.id, mode));
  const response = await fetch(info.url, { cache: "no-store" });
  if (!response.ok) throw new Error((await response.json().catch(() => null))?.message ?? "The file could not be opened.");
  return { blob: await response.blob(), info };
}

function UploadForm({ formId, kinds, disabled, onSubmit }) {
  const { register, handleSubmit, control, setValue, formState: { errors } } = useForm({
    resolver: zodResolver(addDocumentSchema),
    defaultValues: { kind: null, title: "", note: "", fileId: null },
  });
  const [uploaded, setUploaded] = useState(null); // { id, name } of the file already stored by the engine
  const kind = useWatch({ control, name: "kind" });
  return (
    <form id={formId} onSubmit={handleSubmit(onSubmit)} noValidate className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
      <ChoiceField
        control={control}
        name="kind"
        id="document-kind"
        label="Kind"
        options={kinds.map((value) => ({ value, label: DOCUMENT_KIND_LABELS[value] }))}
        error={errors.kind}
        disabled={disabled}
        onChange={() => {
          // The file is uploaded under the purpose of its kind, so a different kind needs the file again.
          setUploaded(null);
          setValue("fileId", null);
        }}
      />
      <Field className="gap-1" data-invalid={Boolean(errors.title)}>
        <FieldLabel htmlFor="document-title" className="text-xs">Title</FieldLabel>
        <Input id="document-title" {...register("title")} disabled={disabled} aria-invalid={Boolean(errors.title)} />
        <FieldError className="text-xs" errors={[errors.title]} />
      </Field>
      <Field className="gap-1 sm:col-span-2" data-invalid={Boolean(errors.note)}>
        <FieldLabel htmlFor="document-note" className="text-xs">Note</FieldLabel>
        <Textarea id="document-note" rows={2} {...register("note")} disabled={disabled} aria-invalid={Boolean(errors.note)} />
        <FieldError className="text-xs" errors={[errors.note]} />
      </Field>
      <div className="flex flex-col gap-1 sm:col-span-2" data-invalid={Boolean(errors.fileId)}>
        {!kind ? (
          <p className="text-sm text-muted-foreground">Choose the kind first, then the file.</p>
        ) : uploaded ? (
          <p className="text-sm" role="status">File ready: <span className="font-medium">{uploaded.name}</span></p>
        ) : (
          <FileUpload
            key={kind}
            purpose={PURPOSE_OF_KIND(kind)}
            accept={ACCEPT}
            maxMb={25}
            label="File"
            onUploaded={(file) => {
              setUploaded({ id: file.id, name: file.name });
              setValue("fileId", file.id, { shouldValidate: true });
            }}
          />
        )}
        {errors.fileId && <p className="text-xs text-destructive" role="alert">{errors.fileId.message}</p>}
      </div>
    </form>
  );
}

// data: profileDocumentService.list(...) with removed rows included. viewerName: who is looking (printed on the viewer).
export function SectionDocuments({ personId, data, viewerName }) {
  const router = useRouter();
  const online = useOnlineStatus();
  const [pending, startTransition] = useTransition();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState(null);
  const [showRemoved, setShowRemoved] = useState(false);
  const [error, setError] = useState(null);
  const [viewer, setViewer] = useState(null);
  const [busyId, setBusyId] = useState(null);

  const removedCount = data.documents.filter((row) => !row.isActive).length;
  const visible = data.documents.filter((row) => row.isActive || showRemoved);
  const kinds = DOCUMENT_KINDS.filter((value) => value !== "ID_PROOF" || data.canAddIdProof);

  function run(call, { toast, onDone }) {
    setError(null);
    startTransition(async () => {
      try {
        await unwrapAction(call());
        toast();
        onDone?.();
        router.refresh();
      } catch (failure) {
        const message = failure?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError("Couldn't save", message);
      }
    });
  }

  async function open(row, mode) {
    setBusyId(row.id);
    try {
      const { blob, info } = await fetchDocument(personId, row, mode);
      if (mode === "view") setViewer({ row, blob, info });
      else {
        const href = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = href;
        link.download = info.name;
        link.click();
        setTimeout(() => URL.revokeObjectURL(href), 0);
      }
    } catch (failure) {
      notifyError("Couldn't open the file", failure.message);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section id="documents" aria-labelledby="documents-title" className="scroll-mt-24 lg:scroll-mt-[calc(var(--profile-header-h,0px)+1rem)]">
      <SavingOverlay show={pending} />
      <Card className="rounded-2xl shadow-sm [--card-spacing:--spacing(6)]">
        <CardHeader className="border-b border-border/60">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <SectionHeading id="documents" title="Documents" description="Certificates, ID proofs and letters. Files are scanned, stored encrypted and opened through a one-time link." />
            {data.canView && (
              <div className="flex items-center gap-3">
                {removedCount > 0 && (
                  <div className="flex items-center gap-2">
                    <Switch id="documents-removed" checked={showRemoved} onCheckedChange={setShowRemoved} />
                    <Label htmlFor="documents-removed" className="text-xs">Show removed ({removedCount})</Label>
                  </div>
                )}
                {data.canAdd && (
                  <Button type="button" size="sm" onClick={() => { setError(null); setAdding(true); }} disabled={!online}>
                    <Plus /> Upload
                  </Button>
                )}
              </div>
            )}
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {!data.canView ? (
            <Alert>
              <AlertDescription>
                You can view this profile but not its documents{data.hiddenCount > 0 ? ` (${data.hiddenCount} on file)` : ""}. Ask an administrator for the profile documents right.
              </AlertDescription>
            </Alert>
          ) : (
            <>
              {error && !adding && !removing && (
                <Alert variant="destructive" className="border-destructive/40">
                  <AlertDescription className="text-destructive">{error}</AlertDescription>
                </Alert>
              )}
              {visible.length === 0 ? (
                <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed bg-muted/20 px-4 py-8 text-center">
                  <span className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
                    <SectionIcon id="documents" />
                  </span>
                  <p className="text-sm text-muted-foreground">No documents listed yet.</p>
                  {data.canAdd && (
                    <Button type="button" variant="outline" size="sm" onClick={() => { setError(null); setAdding(true); }} disabled={!online}>
                      <Plus /> Upload a document
                    </Button>
                  )}
                </div>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Document</TableHead>
                      <TableHead>Kind</TableHead>
                      <TableHead>Added</TableHead>
                      <TableHead>Size</TableHead>
                      <TableHead className="w-px text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {visible.map((row) => (
                      <TableRow key={row.id} className={row.isActive ? undefined : "text-muted-foreground"}>
                        {row.restricted ? (
                          <>
                            <TableCell colSpan={2}>
                              <span className="flex items-center gap-2">
                                <Lock className="size-4" aria-hidden="true" />
                                <span>Restricted</span>
                                <Badge variant="outline">{DOCUMENT_KIND_LABELS.ID_PROOF}</Badge>
                                {!row.isActive && <Badge variant="outline">Removed</Badge>}
                              </span>
                            </TableCell>
                            <TableCell>-</TableCell>
                            <TableCell>-</TableCell>
                            <TableCell />
                          </>
                        ) : (
                          <>
                            <TableCell>
                              <div className="flex flex-col">
                                <span className="font-medium">{row.title || row.fileName || "Document"}</span>
                                {row.title && row.fileName && <span className="text-xs text-muted-foreground">{row.fileName}</span>}
                                {row.note && <span className="text-xs text-muted-foreground">{row.note}</span>}
                              </div>
                            </TableCell>
                            <TableCell>
                              <span className="flex flex-wrap items-center gap-1">
                                <Badge variant="secondary">{DOCUMENT_KIND_LABELS[row.kind]}</Badge>
                                {!row.isActive && <Badge variant="outline">Removed</Badge>}
                              </span>
                            </TableCell>
                            <TableCell>{row.createdAt ? row.createdAt.slice(0, 10) : "-"}</TableCell>
                            <TableCell>{sizeOf(row.sizeBytes)}</TableCell>
                            <TableCell className="text-right whitespace-nowrap">
                              {previewable(row) && (
                                <Button type="button" variant="ghost" size="icon-sm" aria-label={`View ${row.title || row.fileName || "document"}`} disabled={busyId === row.id || !online} onClick={() => open(row, "view")}>
                                  <Eye />
                                </Button>
                              )}
                              {!row.viewOnly && (
                                <Button type="button" variant="ghost" size="icon-sm" aria-label={`Download ${row.title || row.fileName || "document"}`} disabled={busyId === row.id || !online} onClick={() => open(row, "download")}>
                                  <Download />
                                </Button>
                              )}
                              {data.canAdd && row.isActive && (
                                <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove ${row.title || row.fileName || "document"}`} className="text-destructive" disabled={!online} onClick={() => { setError(null); setRemoving(row); }}>
                                  <Trash2 />
                                </Button>
                              )}
                            </TableCell>
                          </>
                        )}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
              {data.hiddenCount > 0 && <p className="text-xs text-muted-foreground">{data.hiddenCount} more not shown to you.</p>}
            </>
          )}
        </CardContent>
      </Card>

      <Dialog open={adding} onOpenChange={(open) => { if (!open && !pending) setAdding(false); }}>
        {/* The Kind box becomes a searchable box with six or more choices, which opens its list when focused: do not focus it on open. */}
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl" onOpenAutoFocus={(event) => event.preventDefault()}>
          <DialogHeader>
            <DialogTitle>Upload a document</DialogTitle>
            <DialogDescription>Choose the kind, then the file. It is scanned for viruses before it is accepted.</DialogDescription>
          </DialogHeader>
          {adding && (
            <UploadForm
              formId="documents-form"
              kinds={kinds}
              disabled={pending}
              onSubmit={(values) => run(() => addDocumentAction(personId, values), { toast: () => notifySaved({ entity: "document" }), onDone: () => setAdding(false) })}
            />
          )}
          {error && (
            <Alert variant="destructive" className="border-destructive/40">
              <AlertDescription className="text-destructive">{error}</AlertDescription>
            </Alert>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setAdding(false)} disabled={pending}>Cancel</Button>
            <Button type="submit" form="documents-form" disabled={pending || !online}>{pending ? "Saving..." : "Save"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={Boolean(removing)} onOpenChange={(open) => { if (!open && !pending) setRemoving(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove this document?</AlertDialogTitle>
            <AlertDialogDescription>It leaves the list but the file is kept, and you can see it again with &quot;Show removed&quot;.</AlertDialogDescription>
            {error && removing && <p role="alert" className="text-sm text-destructive">{error}</p>}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Keep it</AlertDialogCancel>
            <AlertDialogAction
              disabled={pending}
              onClick={(event) => {
                event.preventDefault();
                run(() => deactivateDocumentAction(personId, removing.id), { toast: () => notifyDeleted({ entity: "document", verb: "removed" }), onDone: () => setRemoving(null) });
              }}
            >
              Remove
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
        allowDownload={Boolean(viewer) && !viewer.info.viewOnly}
        allowPrint={false}
        watermarkLines={null}
        onDownload={() => viewer && open(viewer.row, "download")}
      />
    </section>
  );
}
