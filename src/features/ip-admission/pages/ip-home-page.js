import Link from "next/link";
import { BedDouble, ClipboardList } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { requireUser } from "@/lib/auth";
import { getModule } from "@/constants/nav";
import { ipAdmissionService } from "@/features/ip-admission/services/ipAdmissionService";
import { paths } from "../constants/ip-admission-constants";

export const metadata = { title: "IP — Ahanex" };

// The IP home: what is waiting at the admission desk and who is admitted. Each figure needs its own right; the other parts of the module are listed as planned.
export default async function IpHomePage() {
  const actor = await requireUser();
  const overview = await ipAdmissionService.overview(actor);
  const mod = getModule("ip");
  const tiles = [
    overview.pendingRequests !== null && { title: "Admission requests waiting", value: overview.pendingRequests, href: paths.requests, icon: ClipboardList, tone: "text-chart-3" },
    overview.standing !== null && { title: "Patients admitted now", value: overview.standing, href: paths.admissions, icon: BedDouble, tone: "text-chart-1" },
    overview.admittedToday !== null && { title: "Admitted today", value: overview.admittedToday, href: paths.admissions, icon: BedDouble, tone: "text-chart-2" },
  ].filter(Boolean);

  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-col gap-0.5">
        <h1 className="font-heading text-2xl font-bold tracking-tight">IP</h1>
        <p className="text-sm text-muted-foreground">Inpatient admission. Use the menu on the left to open a page.</p>
      </header>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {tiles.map((t) => (
          <Link key={t.title} href={t.href}>
            <Card size="sm" className="transition-colors hover:bg-muted/50">
              <CardContent className="flex items-center gap-3">
                <t.icon className={`size-6 shrink-0 ${t.tone}`} aria-hidden="true" />
                <div className="flex flex-col">
                  <span className={`text-3xl font-bold tabular-nums ${t.value === 0 ? "text-muted-foreground" : t.tone}`}>{t.value}</span>
                  <span className="text-sm text-muted-foreground">{t.title}</span>
                </div>
              </CardContent>
            </Card>
          </Link>
        ))}
        {tiles.length === 0 && <p className="text-sm text-muted-foreground">You do not have the right to see any figure here.</p>}
      </div>
      {mod?.soon?.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold">Coming next in the IP module</h2>
          <div className="flex flex-wrap gap-2">
            {mod.soon.map((s) => (
              <span key={s.title} className="flex items-center gap-1.5 rounded-md border bg-card px-2.5 py-1 text-sm text-muted-foreground">
                <s.icon className="size-4" aria-hidden="true" /> {s.title}
              </span>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
