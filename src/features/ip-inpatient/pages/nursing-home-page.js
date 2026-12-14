import Link from "next/link";
import { forbidden } from "next/navigation";
import { BedDouble, ClipboardCheck, LogOut, UserPlus } from "lucide-react";
import { holdsAnywhere, requireUser } from "@/lib/auth";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ipInpatientService } from "@/features/ip-inpatient/services/ipInpatientService";
import { paths } from "../constants/ip-inpatient-constants";

export const metadata = { title: "Nursing Station — Ahanex" };

const stationHref = (id) => `${paths.list}?station=${id}`;

// The Nursing Station landing page: the day's figures and the patients now in each nursing station. Each tile opens the inpatient list.
export default async function NursingHomePage() {
  const actor = await requireUser();
  if (!holdsAnywhere(actor, "IP.INPATIENT.VIEW")) forbidden();
  const { figures, stations, withoutStation } = await ipInpatientService.overview(actor);
  const tiles = [
    { title: "Patients admitted now", value: figures.admittedNow, icon: BedDouble, tone: "text-chart-1", href: paths.list },
    { title: "Admitted today", value: figures.admittedToday, icon: UserPlus, tone: "text-chart-4", href: paths.list },
    { title: "Discharged today", value: figures.dischargedToday, icon: LogOut, tone: "text-chart-2", href: null },
    { title: "Discharge summaries pending", value: figures.summaryPending, icon: ClipboardCheck, tone: "text-chart-3", href: null },
  ];
  const Tile = ({ t }) => {
    const body = (
      <Card size="sm" className={t.href ? "transition-colors hover:bg-muted/50" : undefined}>
        <CardContent className="flex items-center gap-3">
          <t.icon className={`size-6 shrink-0 ${t.tone}`} aria-hidden="true" />
          <div className="flex flex-col">
            <span className={`text-3xl font-bold tabular-nums ${t.value === 0 ? "text-muted-foreground" : t.tone}`}>{t.value}</span>
            <span className="text-sm text-muted-foreground">{t.title}</span>
          </div>
        </CardContent>
      </Card>
    );
    return t.href ? <Link href={t.href}>{body}</Link> : body;
  };

  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-col gap-0.5">
        <h1 className="font-heading text-2xl font-bold tracking-tight">Nursing Station</h1>
        <p className="text-sm text-muted-foreground">The patients in the clinic today. Use the menu on the left to open the inpatient list.</p>
      </header>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {tiles.map((t) => (
          <Tile key={t.title} t={t} />
        ))}
      </div>
      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Patients by nursing station</CardTitle>
        </CardHeader>
        <CardContent>
          {stations.length === 0 && withoutStation === 0 ? (
            <p className="py-4 text-center text-sm text-muted-foreground">No nursing station is set up and no patient is admitted.</p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {stations.map((s) => (
                <Link key={s.stationId} href={stationHref(s.stationId)} className="flex items-center justify-between rounded-md border px-3 py-2 transition-colors hover:bg-muted/50">
                  <span className="font-medium">{s.name}</span>
                  <span className={`text-2xl font-bold tabular-nums ${s.patients === 0 ? "text-muted-foreground" : "text-chart-1"}`}>{s.patients}</span>
                </Link>
              ))}
              {withoutStation > 0 && (
                <Link href={stationHref("none")} className="flex items-center justify-between rounded-md border border-dashed px-3 py-2 transition-colors hover:bg-muted/50">
                  <span className="text-muted-foreground">No station</span>
                  <span className="text-2xl font-bold tabular-nums text-chart-3">{withoutStation}</span>
                </Link>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
