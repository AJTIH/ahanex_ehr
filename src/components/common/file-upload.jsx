"use client";

import { useRef, useState } from "react";
import { FileUp, Loader2 } from "lucide-react";
import { notifyError } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";

// Reusable upload control for any module's file purpose. The checks here (size, type) are only for fast
// feedback — the SERVER decides: it re-checks the size, verifies the real type from the file's bytes, scans it
// for viruses and encrypts it before it is stored. fetch() cannot report upload progress, so XMLHttpRequest is used.
//
//   purpose      registered in features/file/constants/file-constants.js
//   accept       e.g. ".pdf,.png" (browser hint only)
//   maxMb        client-side pre-check; must not exceed the purpose's limit
//   onUploaded   called with the stored file's details after success
//   query        extra query parameters for the upload route (e.g. { sensitivity: "VIEW_ONLY" })
//   validate     optional (file) => message | null, run when a file is chosen; a message blocks the upload (feedback only: the server decides)
export function FileUpload({ purpose, accept, maxMb = 10, label = "File", onUploaded, query = {}, validate }) {
  const online = useOnlineStatus();
  const inputRef = useRef(null);
  const [file, setFile] = useState(null);
  const [phase, setPhase] = useState("idle"); // idle | uploading | checking
  const [percent, setPercent] = useState(0);
  const [error, setError] = useState(null);
  const busy = phase !== "idle";

  function choose(event) {
    const chosen = event.target.files?.[0] ?? null;
    setError(null);
    if (chosen && chosen.size > maxMb * 1024 * 1024) {
      setFile(null);
      setError(`The file is too large. The limit is ${maxMb} MB.`);
      event.target.value = "";
      return;
    }
    const problem = chosen && validate ? validate(chosen) : null;
    if (problem) {
      setFile(null);
      setError(problem);
      event.target.value = "";
      return;
    }
    setFile(chosen);
  }

  function upload() {
    if (!file) return;
    setError(null);
    setPercent(0);
    setPhase("uploading");

    const body = new FormData();
    body.append("file", file);
    const request = new XMLHttpRequest();
    const params = new URLSearchParams({ purpose, ...query });
    request.open("POST", `/api/files/upload?${params}`);
    request.responseType = "json";
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) setPercent(Math.round((event.loaded / event.total) * 100));
    };
    request.upload.onload = () => setPhase("checking"); // bytes are with the server; it is now scanning and encrypting
    request.onerror = () => fail("The upload failed. Check your connection and try again.");
    request.ontimeout = () => fail("The upload took too long. Try again.");
    request.onload = () => {
      const result = request.response;
      if (request.status === 201 && result?.success) {
        setPhase("idle");
        setFile(null);
        if (inputRef.current) inputRef.current.value = "";
        onUploaded?.(result.data);
      } else {
        fail(result?.message ?? "The upload failed. Try again.");
      }
    };
    request.timeout = 5 * 60 * 1000;
    request.send(body);
  }

  function fail(message) {
    setPhase("idle");
    setError(message);
    notifyError("Couldn't upload the file", message);
  }

  return (
    <div className="flex flex-col gap-3">
      <Field className="gap-1" data-invalid={Boolean(error)}>
        <FieldLabel htmlFor={`upload-${purpose}`} className="text-xs">{label}</FieldLabel>
        <Input id={`upload-${purpose}`} ref={inputRef} type="file" accept={accept} onChange={choose} disabled={busy} aria-invalid={Boolean(error)} />
        <FieldDescription className="text-xs">
          Up to {maxMb} MB. The file is scanned for viruses and stored encrypted.
        </FieldDescription>
        <FieldError className="text-xs">{error}</FieldError>
      </Field>

      {busy && (
        <div className="flex flex-col gap-1" role="status" aria-live="polite">
          <Progress value={phase === "checking" ? 100 : percent} aria-label="Upload progress" />
          <span className="text-xs text-muted-foreground">
            {phase === "uploading" ? `Uploading… ${percent}%` : "Scanning for viruses and encrypting…"}
          </span>
        </div>
      )}

      {!online && (
        <p role="status" className="text-sm text-muted-foreground">
          You&apos;re offline — uploading requires a connection.
        </p>
      )}

      <div>
        <Button type="button" onClick={upload} disabled={!file || busy || !online}>
          {busy ? <Loader2 className="animate-spin" /> : <FileUp />}
          {busy ? "Working…" : "Upload"}
        </Button>
      </div>
    </div>
  );
}
