"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useForm, useWatch, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { CheckCircle2, Lock, XCircle } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { locationFormSchema } from "@/features/file/validations/file-settings-validation";
import { saveFileLocationAction, testFileLocationAction } from "../actions/file-actions";

const SECRETS = [
  ["sftpPassword", "SFTP password"],
  ["sftpHostKeyPin", "Host-key pin"],
  ["encryptionKey", "Encryption key"],
];

// Where files are stored. Only the non-secret parts are edited here; the SFTP password, the host-key pin and the
// encryption key live in .env and are shown only as "set / not set". Changing the location is blocked while files
// exist (they would become unreachable), and "Test connection" does a real write/read/delete before anything is saved.
export function FileLocationCard({ location, source, secrets, activeFiles, localAllowed }) {
  const router = useRouter();
  const online = useOnlineStatus();
  const [pending, startTransition] = useTransition();
  const [testing, startTesting] = useTransition();
  const [submitError, setSubmitError] = useState(null);
  const [testResult, setTestResult] = useState(null);
  const locked = activeFiles > 0;

  const {
    register,
    handleSubmit,
    control,
    getValues,
    trigger,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(locationFormSchema),
    defaultValues: {
      driver: location.driver,
      sftpHost: location.sftpHost,
      sftpPort: Number(location.sftpPort) || 22,
      sftpBaseDir: location.sftpBaseDir,
      localDir: location.localDir,
    },
  });
  const driver = useWatch({ control, name: "driver" });

  function save(data) {
    setSubmitError(null);
    startTransition(async () => {
      try {
        await unwrapAction(saveFileLocationAction(data));
        notifySaved({ entity: "storage location", isEdit: true });
        router.refresh();
      } catch (error) {
        setSubmitError(error.message);
        notifyError("Couldn't save the storage location", error.message);
      }
    });
  }

  async function test() {
    setTestResult(null);
    if (!(await trigger())) return;
    startTesting(async () => {
      try {
        setTestResult(await unwrapAction(testFileLocationAction(getValues())));
      } catch (error) {
        setTestResult({ ok: false, reason: error.message });
      }
    });
  }

  const fromEnv = (field) => (source[field] === ".env" ? " (from .env)" : "");

  return (
    <Card>
      <SavingOverlay show={pending} />
      <CardHeader>
        <CardTitle>Storage location</CardTitle>
        <CardDescription>Where uploaded files are kept. Files are always encrypted before they are stored.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit(save)} className="flex flex-col gap-4">
          <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
            <Field className="gap-1">
              <FieldLabel htmlFor="storage-driver" className="text-xs">Stored on</FieldLabel>
              <Controller
                control={control}
                name="driver"
                render={({ field }) => (
                  <Select value={field.value} onValueChange={field.onChange} disabled={locked}>
                    <SelectTrigger id="storage-driver" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="sftp">Storage server (SFTP)</SelectItem>
                      {(localAllowed || field.value === "local") && <SelectItem value="local">Folder on this server (development only)</SelectItem>}
                    </SelectContent>
                  </Select>
                )}
              />
              <FieldDescription className="text-xs">{source.driver === ".env" ? "Currently from .env" : "Saved here"}</FieldDescription>
            </Field>

            {driver === "sftp" ? (
              <>
                <Field className="gap-1" data-invalid={Boolean(errors.sftpHost)}>
                  <FieldLabel htmlFor="sftp-host" className="text-xs">Host or IP address</FieldLabel>
                  <Input id="sftp-host" {...register("sftpHost")} disabled={locked} placeholder="10.0.0.50" aria-invalid={Boolean(errors.sftpHost)} />
                  <FieldError className="text-xs" errors={[errors.sftpHost]} />
                  <FieldDescription className="text-xs">{`Host${fromEnv("sftpHost")}`}</FieldDescription>
                </Field>
                <Field className="gap-1" data-invalid={Boolean(errors.sftpPort)}>
                  <FieldLabel htmlFor="sftp-port" className="text-xs">Port</FieldLabel>
                  <Input id="sftp-port" type="number" {...register("sftpPort")} disabled={locked} aria-invalid={Boolean(errors.sftpPort)} />
                  <FieldError className="text-xs" errors={[errors.sftpPort]} />
                </Field>
                <Field className="gap-1 sm:col-span-2 lg:col-span-3" data-invalid={Boolean(errors.sftpBaseDir)}>
                  <FieldLabel htmlFor="sftp-base-dir" className="text-xs">Folder on the storage server</FieldLabel>
                  <Input id="sftp-base-dir" {...register("sftpBaseDir")} disabled={locked} placeholder="/data/chams" aria-invalid={Boolean(errors.sftpBaseDir)} />
                  <FieldError className="text-xs" errors={[errors.sftpBaseDir]} />
                  <FieldDescription className="text-xs">{`The storage account should be limited to this folder${fromEnv("sftpBaseDir")}.`}</FieldDescription>
                </Field>
              </>
            ) : (
              <Field className="gap-1 sm:col-span-2 lg:col-span-2" data-invalid={Boolean(errors.localDir)}>
                <FieldLabel htmlFor="local-dir" className="text-xs">Folder on this server</FieldLabel>
                <Input id="local-dir" {...register("localDir")} disabled={locked} placeholder="D:\chams-files" aria-invalid={Boolean(errors.localDir)} />
                <FieldError className="text-xs" errors={[errors.localDir]} />
                <FieldDescription className="text-xs">{`Must be outside the application folder${fromEnv("localDir")}.`}</FieldDescription>
              </Field>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2" aria-label="Secrets kept in .env">
            <span className="text-xs text-muted-foreground">Kept in .env (never shown here):</span>
            {SECRETS.filter(([key]) => driver === "sftp" || key === "encryptionKey").map(([key, label]) => (
              <Badge key={key} variant={secrets[key] ? "secondary" : "destructive"}>
                {label}: {secrets[key] ? "set" : "not set"}
              </Badge>
            ))}
          </div>

          {locked && (
            <p className="flex items-start gap-2 rounded-md border border-border bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
              <Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              <span>
                {activeFiles} stored file{activeFiles === 1 ? " is" : "s are"} at the current location, so it is locked. Delete {activeFiles === 1 ? "it" : "them"} first to move storage.
              </span>
            </p>
          )}

          {testResult && (
            <p role="status" className="flex items-start gap-2 text-sm">
              {testResult.ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-chart-2" aria-hidden /> : <XCircle className="mt-0.5 size-4 shrink-0 text-chart-5" aria-hidden />}
              <span>{testResult.ok ? "Connection works: a test file was written, read back and removed." : testResult.reason}</span>
            </p>
          )}
          {submitError && <p role="alert" className="text-sm text-destructive">{submitError}</p>}
          {!online && (
            <p role="status" className="text-sm text-muted-foreground">
              You&apos;re offline — this action requires a connection.
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" onClick={test} disabled={testing || pending || !online}>
              {testing ? "Testing..." : "Test connection"}
            </Button>
            <Button type="submit" disabled={pending || locked || !online}>
              {pending ? "Saving..." : "Save location"}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
