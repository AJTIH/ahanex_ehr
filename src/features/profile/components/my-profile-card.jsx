import Link from "next/link";
import { ArrowRight, Briefcase, Building2, CalendarDays, Cake, Hash, Hourglass, Mail, Phone, Users } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { campusToday } from "@/features/employee/rules/termRules";
import { ageFromDob } from "@/features/profile/lib/list-rules";
import { serviceLabel } from "./profile-header";

const TERM_STATUS = { ACTIVE: "Active", LEFT: "Left", CLOSED: "Term closed" };

const initialsOf = (name) =>
  String(name ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join("") || "?";

const longDate = (day) => (day ? new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : null);

function Fact({ icon: Icon, label, value }) {
  if (!value) return null;
  return (
    <div className="flex min-w-0 items-center gap-2.5 text-sm">
      <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <dt className="shrink-0 text-xs text-muted-foreground">{label}</dt>
      <dd className="min-w-0 truncate font-medium">{value}</dd>
    </div>
  );
}

// Stacked (side panel) layout: label above value, icon in a tinted tile, long values wrap instead of truncating.
function Row({ icon: Icon, label, value, href }) {
  if (!value) return null;
  return (
    <div className="flex min-w-0 items-start gap-3">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
        <Icon className="size-4" aria-hidden="true" />
      </span>
      <div className="flex min-w-0 flex-col">
        <dt className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">{label}</dt>
        <dd className="text-sm leading-snug font-medium break-words">
          {href ? (
            <a href={href} className="hover:underline focus-visible:outline-2 focus-visible:outline-ring">
              {value}
            </a>
          ) : (
            value
          )}
        </dd>
      </div>
    </div>
  );
}

function IdChip({ label, value }) {
  if (!value) return null;
  return (
    <div className="flex min-w-0 flex-col rounded-xl bg-muted/60 px-3 py-2">
      <dt className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">{label}</dt>
      <dd className="truncate font-mono text-base font-semibold">{value}</dd>
    </div>
  );
}

function Stat({ icon: Icon, value, label }) {
  return (
    <div className="flex min-w-0 items-center gap-3 rounded-xl bg-card p-3 shadow-xs ring-1 ring-foreground/5">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
        <Icon className="size-4" aria-hidden="true" />
      </span>
      <div className="flex min-w-0 flex-col">
        <span className="truncate text-sm leading-tight font-semibold">{value ?? "—"}</span>
        <span className="truncate text-xs text-muted-foreground">{label}</span>
      </div>
    </div>
  );
}

// Server component. card: myProfileService.getCard(...) with linked = true; photoUrl: the login's own picture or null;
// profileHref: the full profile page, or null when the viewer may not open it.
// stacked: a narrow single-column layout for a side panel (default: the wide three-column layout).
export function MyProfileCard({ card, photoUrl = null, profileHref = null, stacked = false }) {
  const { term } = card;
  const age = ageFromDob(card.dateOfBirth, campusToday());
  const notice = card.noticePeriodDays;
  return (
    <Card className="relative gap-0 overflow-hidden rounded-2xl py-0 shadow-sm">
      <div className="absolute inset-x-0 top-0 h-16 bg-primary/5" aria-hidden="true" />
      <CardContent className={`relative grid gap-6 p-5 pt-6 ${stacked ? "justify-items-center" : "lg:grid-cols-[auto_minmax(0,1fr)_20rem] lg:items-center"}`}>
        <Avatar className="size-28 ring-4 ring-card sm:size-32">
          {photoUrl && <AvatarImage src={photoUrl} alt="" />}
          <AvatarFallback aria-hidden="true" className="bg-primary/10 text-4xl font-semibold text-primary">
            {initialsOf(card.fullName)}
          </AvatarFallback>
        </Avatar>

        <div className={`flex min-w-0 flex-col gap-3 ${stacked ? "w-full" : ""}`}>
          <div className={`flex min-w-0 flex-col gap-1 ${stacked ? "items-center text-center" : ""}`}>
            <h1 className="font-heading text-2xl font-bold tracking-tight">{card.fullName}</h1>
            <p className="text-sm text-muted-foreground">
              {term ? [term.designation, term.department].filter(Boolean).join(" · ") || "No placement yet" : "No employment on record"}
            </p>
            <div className={`flex flex-wrap items-center gap-1.5 ${stacked ? "justify-center" : ""}`}>
              {term && <Badge variant={term.status === "ACTIVE" ? "default" : "secondary"}>{TERM_STATUS[term.status] ?? term.status}</Badge>}
              {term?.termEnd && <Badge variant="outline">Term ends {longDate(term.termEnd)}</Badge>}
            </div>
          </div>

          {stacked ? (
            <div className="flex flex-col gap-4 border-t pt-4">
              {term && (
                <dl className="grid grid-cols-2 gap-2">
                  <IdChip label="Emp No" value={term.employeeNo} />
                </dl>
              )}
              {term && (
                <dl className="flex flex-col gap-3">
                  <Row icon={Building2} label="Organization" value={term.organization} />
                  <Row icon={Users} label="Department" value={term.department} />
                  <Row icon={Briefcase} label="Designation" value={term.designation} />
                  <Row icon={CalendarDays} label="Since" value={longDate(term.termStart)} />
                </dl>
              )}
              <dl className="flex flex-col gap-3 border-t pt-4">
                <Row icon={Phone} label="Mobile" value={card.mobile} href={card.mobile ? `tel:${card.mobile}` : undefined} />
                <Row icon={Mail} label="E-mail" value={card.email} href={card.email ? `mailto:${card.email}` : undefined} />
              </dl>
            </div>
          ) : (
            <dl className={`grid gap-x-6 gap-y-2 border-t pt-3 sm:grid-cols-2 xl:grid-cols-3`}>
              {term && <Fact icon={Hash} label="Emp No" value={term.employeeNo} />}
              {term && <Fact icon={Building2} label="Organization" value={term.organization} />}
              {term && <Fact icon={Users} label="Department" value={term.department} />}
              {term && <Fact icon={Briefcase} label="Designation" value={term.designation} />}
              {term && <Fact icon={CalendarDays} label="Since" value={longDate(term.termStart)} />}
              <Fact icon={Phone} label="Mobile" value={card.mobile} />
              <Fact icon={Mail} label="E-mail" value={card.email} />
            </dl>
          )}

          {profileHref && (
            <div className={stacked ? "flex justify-center" : undefined}>
              <Button asChild size="sm" variant="outline">
                <Link href={profileHref}>
                  View my full profile
                  <ArrowRight />
                </Link>
              </Button>
            </div>
          )}
        </div>

        <div className={`flex flex-col gap-2 rounded-2xl bg-primary/5 p-4 ${stacked ? "w-full" : ""}`}>
          <p className="font-heading text-sm font-semibold">At a glance</p>
          <div className="grid grid-cols-2 gap-2">
            <Stat icon={Hourglass} value={term ? serviceLabel(term.termStart) : null} label="In service" />
            <Stat icon={Cake} value={age === null || age === undefined ? null : `${age} yrs`} label="Age" />
            <Stat icon={CalendarDays} value={notice === null ? null : `${notice} ${notice === 1 ? "day" : "days"}`} label="Notice period" />
            <Stat icon={Briefcase} value={term ? longDate(term.employmentStart) : null} label="Employed since" />
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
