"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, Upload, X } from "lucide-react";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { MAX_FILES_PER_VERSION } from "@/features/document/validations/document-validation";

const ACCEPT = ".pdf,.png,.jpg,.jpeg,.webp,.docx,.xlsx,.doc,.xls";
const MAX_MB = 25;

const sizeText = (bytes) => (bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);
const extensionOf = (name) => (name.includes(".") ? name.split(".").pop().toUpperCase() : "FILE");

// Several files for one version of a document. Each file is sent to the file engine as soon as it is chosen (it is
// virus-scanned and encrypted there); the form then saves the ids of the files that came back ready. The checks here
// are only for fast feedback: the server decides.
//   onChange(ids)  the stored-file ids that are ready, in the order they were added
//   onBusy(bool)   true while any file is still uploading, so the form can hold its Save button
export function DocumentFilesUploader({ onChange, onBusy, invalid = false }) {
  const online = useOnlineStatus();
  const inputRef = useRef(null);
  const nextKey = useRef(1);
  const [files, setFiles] = useState([]); // { key, name, size, status: uploading | ready | error, id, error }
  const [dragging, setDragging] = useState(false);

  // After every change of the list, tell the form what is ready and whether anything is still in flight.
  const listeners = useRef({ onChange, onBusy });
  useEffect(() => {
    listeners.current = { onChange, onBusy };
  });
  useEffect(() => {
    listeners.current.onChange?.(files.filter((f) => f.status === "ready").map((f) => f.id));
    listeners.current.onBusy?.(files.some((f) => f.status === "uploading"));
  }, [files]);
  const commit = (update) => setFiles(update);

  async function send(entry, file) {
    const patch = (changes) => commit((list) => list.map((f) => (f.key === entry.key ? { ...f, ...changes } : f)));
    try {
      const body = new FormData();
      body.append("file", file);
      const response = await fetch("/api/files/upload?purpose=DOCUMENT", { method: "POST", body });
      const result = await response.json().catch(() => null);
      if (response.status === 201 && result?.success) patch({ status: "ready", id: result.data.id });
      else patch({ status: "error", error: result?.message ?? "The upload failed. Remove it and try again." });
    } catch {
      patch({ status: "error", error: "The upload failed. Check your connection, remove it and try again." });
    }
  }

  function add(chosen) {
    const room = MAX_FILES_PER_VERSION - files.length;
    const accepted = [...chosen].slice(0, Math.max(room, 0));
    const entries = accepted.map((file) => {
      const entry = { key: nextKey.current++, name: file.name, size: file.size, status: "uploading", id: null, error: null };
      if (file.size > MAX_MB * 1024 * 1024) return { entry: { ...entry, status: "error", error: `Too large. The limit is ${MAX_MB} MB.` }, file: null };
      return { entry, file };
    });
    commit((list) => [...list, ...entries.map((e) => e.entry)]);
    for (const { entry, file } of entries) if (file) send(entry, file);
    if (inputRef.current) inputRef.current.value = "";
  }

  const remove = (key) => commit((list) => list.filter((f) => f.key !== key));
  const full = files.length >= MAX_FILES_PER_VERSION;
  const ready = files.filter((f) => f.status === "ready").length;

  return (
    <div className="flex flex-col gap-3">
      <div
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          if (online && !full) add(event.dataTransfer.files);
        }}
        className={cn(
          "flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed p-5",
          dragging ? "border-primary bg-primary/5" : "bg-muted/30",
          invalid && "border-destructive",
        )}
      >
        <div className="flex min-w-0 items-center gap-3">
          <Upload className="size-6 shrink-0 text-muted-foreground" aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-sm font-medium">Drop files here</p>
            <p className="text-xs text-muted-foreground">
              PDF, image, Word or Excel, up to {MAX_MB} MB each and {MAX_FILES_PER_VERSION} files. Each file is virus-scanned and encrypted before it is stored.
            </p>
          </div>
        </div>
        <input ref={inputRef} id="document-files" type="file" multiple accept={ACCEPT} className="sr-only" onChange={(event) => add(event.target.files)} disabled={!online || full} />
        <Button type="button" variant="outline" onClick={() => inputRef.current?.click()} disabled={!online || full}>
          Choose files
        </Button>
      </div>

      {files.length > 0 && (
        <ul aria-label="Files chosen" className="flex flex-col gap-2">
          {files.map((file) => (
            <li key={file.key} className="flex items-center gap-3 rounded-md border py-1 pl-3 pr-1">
              <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-muted-foreground">{extensionOf(file.name)}</span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-sm font-medium">{file.name}</span>
                {file.status === "error" ? (
                  <span role="alert" className="text-xs text-destructive">{file.error}</span>
                ) : (
                  <span className="flex items-center gap-1 text-xs text-muted-foreground">
                    {file.status === "uploading" && <Loader2 className="size-3 animate-spin" aria-hidden="true" />}
                    {sizeText(file.size)} · {file.status === "uploading" ? "uploading and scanning…" : "ready"}
                  </span>
                )}
              </span>
              <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove ${file.name}`} onClick={() => remove(file.key)} disabled={file.status === "uploading"}>
                <X />
              </Button>
            </li>
          ))}
        </ul>
      )}

      <p className="text-xs text-muted-foreground" aria-live="polite">
        {files.length === 0 ? "No files chosen yet." : `${ready} of ${files.length} file${files.length === 1 ? "" : "s"} ready.`}
        {!online && " You're offline — uploading requires a connection."}
      </p>
    </div>
  );
}
