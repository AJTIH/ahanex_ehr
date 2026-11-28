import { CheckCircle2, XCircle } from "lucide-react";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { BackToSettingsButton } from "@/components/common/back-to-settings-button";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { FILE_PURPOSES } from "@/features/file/constants/file-constants";
import { fileService } from "@/features/file/services/fileService";
import { fileSettingsService } from "@/features/file/services/fileSettingsService";
import { FileActionsCard } from "../components/file-actions-card";
import { FileLocationCard } from "../components/file-location-card";
import { FileStorageInfoDialog } from "../components/file-storage-info-dialog";
import { FileStorageUploader } from "../components/file-storage-uploader";
import { StoredFilesTable } from "../components/stored-files-table";

export const metadata = { title: "File storage — Ahanex" };

const PURPOSE = "STORAGE_CHECK";

function Check({ label, detail, state }) {
  const Icon = state.ok ? CheckCircle2 : XCircle;
  return (
    <li className="flex items-start gap-2 text-sm">
      <Icon className={`mt-0.5 size-4 shrink-0 ${state.ok ? "text-chart-2" : "text-chart-5"}`} aria-hidden />
      <span>
        <span className="font-medium">{label}</span>
        <span className="text-muted-foreground"> — {state.ok ? detail : state.reason}</span>
      </span>
    </li>
  );
}

export default async function FileStoragePage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "FILE.ACCESS"); // the menu itself
  await requirePagePermission(actor, FILE_PURPOSES[PURPOSE].permission);
  const [overview, settings] = await Promise.all([fileService.overview(actor, PURPOSE), fileSettingsService.get(actor)]);
  const { purpose, driver, scanner, encryption, files, actions } = overview;
  const ready = driver.ok && scanner.ok && encryption.ok;

  return (
    <div className="flex flex-col gap-3">
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <BackToSettingsButton />
            <CardTitle>File storage</CardTitle>
          </div>
          <CardDescription>
            {ready ? "Everything needed for secure uploads is working." : "Uploads are switched off until the items below are fixed."}
          </CardDescription>
          <CardAction>
            <FileStorageInfoDialog />
          </CardAction>
        </CardHeader>
        <CardContent>
          <ul className="flex flex-col gap-2" aria-label="Storage checks">
            <Check label="Storage server" detail={`connected (${driver.name ?? "unknown"})`} state={driver} />
            <Check label="Virus scanner" detail={`active (${scanner.name ?? "unknown"})`} state={scanner} />
            <Check label="Encryption key" detail="loaded" state={encryption} />
          </ul>
          {scanner.name === "mock" && (
            <p className="mt-3 rounded-md border border-border bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
              Development mode: the test scanner only recognises the standard EICAR test file. It is not a real antivirus and is refused in production.
            </p>
          )}
        </CardContent>
      </Card>

      <FileLocationCard
        location={settings.location}
        source={settings.source}
        secrets={settings.secrets}
        activeFiles={settings.activeFiles}
        localAllowed={settings.localAllowed}
      />

      <FileActionsCard actions={settings.actions} overrides={settings.overrides} />

      <Card>
        <CardHeader>
          <CardTitle>Try an upload</CardTitle>
          <CardDescription>The file is checked, scanned, encrypted and stored exactly like a real document.</CardDescription>
        </CardHeader>
        <CardContent>
          <FileStorageUploader
            purpose={PURPOSE}
            accept={purpose.extensions.map((ext) => `.${ext}`).join(",")}
            maxMb={purpose.maxMb}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Test files ({files.length})</CardTitle>
        </CardHeader>
        <CardContent>
          <StoredFilesTable items={files} viewerName={actor.displayName} allow={actions} />
        </CardContent>
      </Card>
    </div>
  );
}
