import Link from "next/link";
import { forbidden } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { BackButton } from "@/components/common/back-button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { settingService } from "@/features/consultation-setting/services/settingService";
import { hhmm } from "../rules/schedule-rules";
import { DoctorPicker } from "../components/doctor-picker";
import { ScheduleGrid } from "../components/schedule-grid";
import { SessionDialog } from "../components/session-dialog";
import { SettingsForm } from "../components/settings-form";

export const metadata = { title: "Consultation settings — Ahanex" };

const PATH = "/clinic/masters/consultation";
const TABS = [
  { value: "sessions", label: "Sessions" },
  { value: "schedule", label: "Doctor schedules" },
  { value: "general", label: "Booking rules" },
];
const first = (value) => (Array.isArray(value) ? value[0] : value);

// Consultation settings: the sessions of the day, each doctor's weekly schedule (token or time slot) and the booking rules.
// The tab and the doctor are in the URL; each tab loads only what it shows.
export default async function ConsultationPage({ searchParams }) {
  const actor = await requireUser();
  await requirePagePermission(actor, "CLINIC.CONSULT.ACCESS"); // the menu itself
  const params = (await searchParams) ?? {};
  const tab = TABS.some((t) => t.value === first(params.tab)) ? first(params.tab) : "sessions";
  const canEdit = holdsAnywhere(actor, "CLINIC.CONSULT.EDIT");

  let sessions;
  let doctors = [];
  let selected = null;
  let schedule = null;
  let settings = null;
  try {
    sessions = await settingService.listSessions(actor); // View right and campus checked in the service
    if (tab === "schedule") {
      doctors = await settingService.doctorChoices(actor);
      const wanted = Number(first(params.doctor));
      selected = doctors.find((d) => d.id === wanted) ?? null;
      if (selected) schedule = await settingService.getSchedule(actor, selected.id);
    }
    if (tab === "general") settings = await settingService.getSettings(actor);
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const activeSessions = sessions.filter((s) => s.isActive);

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <BackButton href="/clinic" label="Back to Clinic" />
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Consultation settings</h1>
          <p className="text-sm text-muted-foreground">When doctors sit, how patients are booked (token or time slot) and the booking rules.</p>
        </div>
      </header>

      <nav aria-label="Settings section" className="flex flex-wrap items-center gap-1">
        {TABS.map((t) => (
          <Button key={t.value} asChild variant={tab === t.value ? "secondary" : "ghost"} size="sm" aria-current={tab === t.value ? "page" : undefined}>
            <Link href={t.value === "sessions" ? PATH : `${PATH}?tab=${t.value}`}>{t.label}</Link>
          </Button>
        ))}
      </nav>

      {tab === "sessions" && (
        <Card>
          <CardHeader className="border-b">
            <CardTitle>Sessions</CardTitle>
            <CardDescription>The parts of the day in which doctors see patients.</CardDescription>
            {canEdit && (
              <div className="ml-auto">
                <SessionDialog />
              </div>
            )}
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Session</TableHead>
                  <TableHead>Time</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="w-12" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {sessions.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={4} className="h-20 text-center text-muted-foreground">
                      No sessions yet — add Morning and Evening to get started.
                    </TableCell>
                  </TableRow>
                ) : (
                  sessions.map((s) => (
                    <TableRow key={s.id}>
                      <TableCell className="font-medium">{s.name}</TableCell>
                      <TableCell className="font-mono text-xs">
                        {hhmm(s.startTime)} – {hhmm(s.endTime)}
                      </TableCell>
                      <TableCell>
                        {s.isActive ? (
                          <Badge variant="outline" className="border-transparent bg-chart-2/15 text-chart-2">In use</Badge>
                        ) : (
                          <Badge variant="outline" className="border-transparent bg-muted text-muted-foreground">Not in use</Badge>
                        )}
                      </TableCell>
                      <TableCell>{canEdit && <SessionDialog session={s} />}</TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {tab === "schedule" && (
        <div className="flex flex-col gap-4">
          {doctors.length === 0 ? (
            <p className="text-sm text-muted-foreground">No doctors yet. Add a doctor first (Clinic → Masters → Doctors).</p>
          ) : (
            <DoctorPicker doctors={doctors} selectedId={selected?.id ?? null} basePath={PATH} />
          )}
          {selected && schedule && (
            <>
              <p className="text-sm text-muted-foreground">
                Weekly schedule of <span className="font-medium text-foreground">{schedule.doctor.fullName}</span>. <strong>Token</strong>: patients get numbers 1, 2, 3 ... up to the limit.{" "}
                <strong>Time slot</strong>: each patient gets a fixed time. <strong>Off</strong>: the doctor does not sit.
              </p>
              <ScheduleGrid key={selected.id} doctor={schedule.doctor} sessions={activeSessions} cells={schedule.cells} canEdit={canEdit} />
            </>
          )}
          {!selected && doctors.length > 0 && <p className="text-sm text-muted-foreground">Choose a doctor to see and set the weekly schedule.</p>}
        </div>
      )}

      {tab === "general" && settings && <SettingsForm settings={settings} canEdit={canEdit} />}
    </div>
  );
}
