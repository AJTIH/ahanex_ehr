import { forbidden, notFound } from "next/navigation";
import { Lock } from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { BackButton } from "@/components/common/back-button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { cn } from "@/lib/utils";
import { StoredFileActions } from "@/features/file/components/stored-file-actions";
import { documentService } from "@/features/document/services/documentService";
import { DocumentActionsBar } from "../components/document-actions-bar";
import { DocumentGrantsPanel } from "../components/document-grants-panel";
import { documentAccessService } from "@/features/document/services/documentAccessService";
import { documentShareService } from "@/features/document/services/documentShareService";
import { DocumentShareDialog } from "../components/document-share-dialog";
import { CategoryCode, StatusBadge, ValidityBadge, categoryPath, validityOf } from "../components/document-badges";

export const metadata = { title: "Document — Ahanex" };

const CUSTODIANS = [
  ["OWNER", "Document owner"],
  ["SAFE_CUSTODIAN", "Safe custodian"],
  ["EXECUTION_CUSTODIAN", "Execution custodian"],
];
// Documents are never deleted from here, so the file's delete button is not offered.
const FILE_ACTIONS = { view: true, download: true, delete: false };

const initials = (name) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0].toUpperCase()).join("");
const extensionOf = (name) => (name.includes(".") ? name.split(".").pop().toUpperCase() : "FILE");

function Row({ label, children }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm font-medium">{children}</dd>
    </div>
  );
}

// How much of the validity period has passed, 0 to 100, for the bar on the validity card.
function validityPercent(document) {
  if (!document.valid_from || !document.valid_to) return null;
  const from = Date.parse(`${document.valid_from}T00:00:00Z`);
  const to = Date.parse(`${document.valid_to}T00:00:00Z`);
  const total = Math.max((to - from) / 86_400_000, 1);
  return Math.min(Math.max(Math.round(((total - Number(document.days_left)) / total) * 100), 0), 100);
}

export default async function DocumentDetailPage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "DOC.DOCUMENT.ACCESS"); // the menu itself

  let document;
  try {
    document = await documentService.get(actor, id); // View right; a secure document also needs the secure right
  } catch (error) {
    if (error?.code === "DOCUMENT_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  // One-time / time-limited access to a secure document: only for those who may manage document rights.
  const showGrants = Boolean(Number(document.is_secure)) && holdsAnywhere(actor, "DOC.RIGHTS.ACCESS");
  const grants = showGrants ? await documentAccessService.listGrants(actor, Number(document.id)).catch(() => []) : [];
  const shareChannels = await documentShareService.channelsFor(actor).catch(() => []);
  const validity = validityOf(document);
  const percent = validityPercent(document);
  const renewer = document.custodians.EXECUTION_CUSTODIAN;

  return (
    <div className="flex flex-col gap-3">
      <Card>
        <CardContent className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 items-start gap-2">
            <BackButton href="/doc/documents" label="Back to documents" />
            <div className="flex min-w-0 flex-col gap-2">
              <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                <CategoryCode document={document} />
                <span>{categoryPath(document)}</span>
              </div>
              <h1 className="flex items-center gap-2 font-heading text-2xl font-bold tracking-tight">
                {Boolean(Number(document.is_secure)) && <Lock className="size-5 shrink-0 text-muted-foreground" aria-label="Secure document" />}
                {document.title}
              </h1>
              <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                <span className="font-mono">{document.document_no}</span>
                <span aria-hidden="true">·</span>
                <span>Version {document.current_version_no}</span>
                <StatusBadge document={document} />
                <ValidityBadge document={document} />
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <DocumentShareDialog documentId={Number(document.id)} channels={shareChannels} />
            <DocumentActionsBar document={document} canAdd={holdsAnywhere(actor, "DOC.DOCUMENT.ADD")} canEdit={holdsAnywhere(actor, "DOC.DOCUMENT.EDIT")} />
          </div>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-3">
          <Card>
            <CardHeader>
              <CardTitle>Who is responsible</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <div className="grid gap-3 sm:grid-cols-3">
                {CUSTODIANS.map(([type, label]) => {
                  const person = document.custodians[type];
                  return (
                    <div key={type} className="flex items-center gap-3 rounded-md border p-3">
                      <Avatar className="size-10">
                        <AvatarFallback className={cn("text-sm font-bold", person ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground")}>{person ? initials(person.name) : "—"}</AvatarFallback>
                      </Avatar>
                      <div className="flex min-w-0 flex-col">
                        <span className="text-xs text-muted-foreground">{label}</span>
                        <span className="truncate text-sm font-medium">{person ? person.name : "Not named"}</span>
                        {person && (
                          <span className="truncate text-xs text-muted-foreground">
                            {person.employeeNo}
                            {person.department ? ` · ${person.department}` : ""}
                            {person.active ? "" : " · has left"}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
              <p className="text-xs text-muted-foreground">
                Paper original kept in:{" "}
                <span className="text-foreground">{document.room ? `${document.room.building} › ${document.room.floor} › ${document.room.name}` : "not recorded"}</span>
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Versions</CardTitle>
              <CardDescription>Newest first. A version is never changed or removed; a correction is a new version.</CardDescription>
            </CardHeader>
            <CardContent>
              <ol className="flex flex-col">
                {document.versions.map((version, index) => {
                  const current = index === 0;
                  const last = index === document.versions.length - 1;
                  return (
                    <li key={version.id} className="flex gap-3">
                      <div className="flex flex-col items-center">
                        <span aria-hidden="true" className={cn("flex size-8 shrink-0 items-center justify-center rounded-full text-sm font-bold", current ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground")}>
                          {version.version_no}
                        </span>
                        {!last && <span aria-hidden="true" className="w-0.5 flex-1 bg-border" />}
                      </div>
                      <div className={cn("flex min-w-0 flex-1 flex-col gap-2", !last && "pb-5")}>
                        <div className="flex flex-col">
                          <span className="flex items-center gap-2 text-sm font-medium">
                            Version {version.version_no}
                            {current && (
                              <Badge variant="outline" className="border-transparent bg-chart-2/15 text-chart-2">
                                Current
                              </Badge>
                            )}
                          </span>
                          <span className="text-sm text-muted-foreground">{version.change_note ?? "First upload"}</span>
                          <span className="text-xs text-muted-foreground">
                            {version.files.length} file{version.files.length === 1 ? "" : "s"} · dated {version.version_date} · uploaded {version.uploaded_at} by {version.uploaded_by_name}
                          </span>
                        </div>
                        <ul className="flex flex-col gap-1.5" aria-label={`Files of version ${version.version_no}`}>
                          {version.files.map((file) => (
                            <li key={file.id} className="flex items-center gap-3 rounded-md border py-1 pl-3 pr-1">
                              <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-muted-foreground">{extensionOf(file.original_name)}</span>
                              <span className="min-w-0 flex-1 truncate text-sm">{file.original_name}</span>
                              <StoredFileActions file={file} viewerName={actor.displayName} allow={FILE_ACTIONS} />
                            </li>
                          ))}
                        </ul>
                      </div>
                    </li>
                  );
                })}
              </ol>
            </CardContent>
          </Card>
        </div>

        <div className="flex flex-col gap-3">
          {document.valid_to != null && (
            <Card>
              <CardHeader>
                <CardTitle>Validity</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                <p className={cn("text-2xl font-bold", validity.tone === "expired" ? "text-chart-5" : validity.tone === "soon" ? "text-chart-3" : "text-chart-2")}>{validity.label}</p>
                {percent != null && (
                  <div role="img" aria-label={`${percent}% of the validity period has passed`} className="h-2 overflow-hidden rounded-full bg-muted">
                    <div className={cn("h-full", validity.tone === "expired" ? "bg-chart-5" : validity.tone === "soon" ? "bg-chart-3" : "bg-chart-2")} style={{ width: `${percent}%` }} />
                  </div>
                )}
                <dl className="grid grid-cols-2 gap-3">
                  <Row label="Valid from">{document.valid_from}</Row>
                  <Row label="Valid to">{document.valid_to}</Row>
                </dl>
                <p className="text-xs text-muted-foreground">{renewer ? `${renewer.name} renews it. ` : ""}Add the renewed copy as a new version.</p>
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader>
              <CardTitle>About this document</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="flex flex-col gap-3">
                <Row label="Trust or company">{document.entity_name}</Row>
                <Row label="Stream">{document.stream_name}</Row>
                <Row label="Group">{document.group_name}</Row>
                <Row label="Document date and time">
                  {document.document_date}, {document.document_time}
                </Row>
                <Row label="Secure">{Number(document.is_secure) ? "Yes: view only, needs the secure right" : "No"}</Row>
                <Row label="Description">
                  <span className="font-normal text-muted-foreground">{document.description || "—"}</span>
                </Row>
              </dl>
            </CardContent>
          </Card>

          {showGrants && <DocumentGrantsPanel documentId={Number(document.id)} grants={grants} canManage={holdsAnywhere(actor, "DOC.RIGHTS.MANAGE")} />}

        </div>
      </div>
    </div>
  );
}
