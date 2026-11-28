import { BadgeCheck, Briefcase, Building2, CalendarDays, ClipboardCheck, FolderOpen, Hash, Hourglass, Mail, Phone, UserRoundCheck, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { campusToday } from "@/features/employee/rules/termRules";
import { employmentIndicators, shortDate } from "@/features/employee/components/employment-indicators";
import { toneOf } from "@/features/employee/components/status-tone";
import { ProfilePhoto } from "./profile-photo";

const TERM_STATUS = { ACTIVE: "Active", LEFT: "Left", CLOSED: "Term closed" };

// The five details the completeness figure counts: date of birth, gender, mobile number, a permanent address and a blood group.
// Informational only: nothing is mandatory. The quick links show an "Add" hint on the lists that are still empty.
const CHECKS = [
  (profile) => Boolean(profile.personal?.dateOfBirth),
  (profile) => Boolean(profile.personal?.gender),
  (profile) => Boolean(profile.contact?.mobileNo),
  (profile) => Boolean(profile.contact?.permanent),
  (profile) => profile.personal?.bloodGroupId !== null && profile.personal?.bloodGroupId !== undefined,
];

// "Profile N of 5". Informational only.
export function profileCompleteness(profile) {
  return { filled: CHECKS.filter((check) => check(profile)).length, total: CHECKS.length };
}

const initialsOf = (name) =>
  String(name ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join("") || "?";

const longDate = (day) => (day ? new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : null);

// One fact of the header: an icon, a label (visible, or read out only by screen readers) and the value. Nothing renders for a value that is not there.
function Fact({ icon: Icon, label, value, hideLabel = false }) {
  if (value === null || value === undefined || value === "") return null;
  return (
    <div className="flex min-w-0 items-center gap-2.5 text-sm">
      <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <dt className={hideLabel ? "sr-only" : "shrink-0 text-xs text-muted-foreground"}>{label}</dt>
      <dd className="min-w-0 truncate font-medium">{value}</dd>
    </div>
  );
}

// Time in service: whole years and months from the start of the term to today ("2 yrs 3 mo", "5 mo", "New").
export function serviceLabel(termStart, today = campusToday()) {
  if (!termStart || !today || termStart > today) return null;
  const [sy, sm, sd] = termStart.split("-").map(Number);
  const [ty, tm, td] = today.split("-").map(Number);
  let months = (ty - sy) * 12 + (tm - sm) - (td < sd ? 1 : 0);
  if (months < 1) return "New";
  const years = Math.floor(months / 12);
  months %= 12;
  return [years ? `${years} ${years === 1 ? "yr" : "yrs"}` : null, months ? `${months} mo` : null].filter(Boolean).join(" ");
}

// "At a glance" is a column of full-width chips, all the same 20px box as the badges of the header: what needs attention first (a probation, a
// contract, an approval waiting), then the two figures (time in service, documents). Each chip: an icon, a label, a detail and, for a due date, the
// days left in a solid pill of the chip's color. Colors come from the theme tokens; full class names so Tailwind sees them.
const GLANCE_TONE = {
  service: { box: "border-chart-1/40 bg-chart-1/10", text: "text-chart-1" },
  documents: { box: "border-chart-3/40 bg-chart-3/10", text: "text-chart-3" },
  unknown: { box: "border-border bg-muted/50", text: "text-muted-foreground" },
};

function GlanceChip({ id, icon: Icon, label, detail = null, pill = null, tone, solid = null }) {
  return (
    <li data-glance={id} className={`flex h-5 w-full min-w-0 items-center gap-1 rounded-4xl border text-xs font-medium whitespace-nowrap ${pill ? "pr-0.5" : "pr-2"} pl-2 ${tone.box}`}>
      <Icon className={`size-3 shrink-0 ${tone.text}`} aria-hidden="true" />
      <span className="shrink-0">{label}</span>
      {detail !== null && <span className="min-w-0 truncate font-normal text-muted-foreground">{detail}</span>}
      {pill && <span className={`ml-auto inline-flex h-4 shrink-0 items-center rounded-full px-1.5 leading-none font-semibold ${solid}`}>{pill}</span>}
    </li>
  );
}

// A figure that is not known is a neutral chip with a dash.
const figureChip = (id, icon, label, value) => {
  const known = value !== null && value !== undefined && value !== "";
  return <GlanceChip key={id} id={id} icon={icon} label={label} detail={known ? value : "—"} tone={known ? GLANCE_TONE[id] : GLANCE_TONE.unknown} />;
};

// The panel on the right of the header. `pending`: { profileApproval, probationConfirmation } each { requestNo } or null (an approval request still open
// for this employee), and profileVerification { level } or null (the verification level still to be done).
function AtAGlance({ profile, probation = null, pending = null, documentCount }) {
  const { term } = profile;
  const attention = employmentIndicators({
    term: term ? { stage: term.stage, categoryName: term.category_name, termEnd: term.term_end, status: term.status } : null,
    probation,
    today: campusToday(),
  });
  const waiting = toneOf("warning");
  return (
    <div className="flex flex-col gap-2 rounded-2xl bg-primary/5 p-4">
      <p className="font-heading text-sm font-semibold">At a glance</p>
      <ul aria-label="At a glance" className="flex flex-col gap-1.5">
        {attention.map((item) => {
          const tone = toneOf(item.countdown?.tone);
          return <GlanceChip key={item.key} id={item.key} icon={item.icon} label={item.label} detail={`${item.verb} ${shortDate(item.date)}`} pill={item.countdown?.text ?? null} tone={tone} solid={tone.solid} />;
        })}
        {pending?.profileApproval && <GlanceChip id="profile-approval" icon={ClipboardCheck} label="Profile approval pending" detail={`request ${pending.profileApproval.requestNo}`} tone={waiting} />}
        {pending?.profileVerification && <GlanceChip id="profile-verification" icon={BadgeCheck} label="Profile verification pending" detail={`Level ${pending.profileVerification.level}`} tone={waiting} />}
        {pending?.probationConfirmation && <GlanceChip id="probation-confirmation" icon={UserRoundCheck} label="Probation confirmation pending" detail={`request ${pending.probationConfirmation.requestNo}`} tone={waiting} />}
        {figureChip("service", Hourglass, "In service", term ? serviceLabel(term.term_start) : null)}
        {figureChip("documents", FolderOpen, "Documents", documentCount === null || documentCount === undefined ? null : String(documentCount))}
      </ul>
    </div>
  );
}

// Server component. profile: profileService.get(...); probation: probationService.get(...) result or null (only for a viewer who may see it);
// photo: { documentId } or null (profileDocumentService.getPhoto); canEditPhoto: the viewer holds the Edit right for this person.
// documentCount: how many active documents the viewer may see (null when none may be seen). pending: the open approval requests, see AtAGlance.
export function ProfileHeader({ profile, probation = null, pending = null, photo = null, canEditPhoto = false, viewOnly = false, documentCount = null }) {
  const { person, term } = profile;
  const { filled, total } = profileCompleteness(profile);
  return (
    <Card className="relative gap-0 rounded-2xl py-0 shadow-sm">
      <div className="absolute inset-x-0 top-0 h-14 bg-primary/5" aria-hidden="true" />
      <CardContent className="relative z-10 grid gap-6 p-5 pt-6 lg:grid-cols-[auto_minmax(0,1fr)_20rem] lg:items-center lg:pr-16">
        <ProfilePhoto personId={person.id} initials={initialsOf(person.full_name)} documentId={photo?.documentId ?? null} canEdit={canEditPhoto} percent={Math.round((filled / total) * 100)} />

        <div className="flex min-w-0 flex-col gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <h1 className="font-heading text-2xl font-bold tracking-tight">{person.full_name}</h1>
            <p className="text-sm text-muted-foreground">
              {term ? [term.designation_name, term.department_name].filter(Boolean).join(" · ") || "No placement yet" : "No employment on record"}
            </p>
            <div className="flex flex-wrap items-center gap-1.5">
              {term && <Badge variant={term.status === "ACTIVE" ? "default" : "secondary"}>{TERM_STATUS[term.status] ?? term.status}</Badge>}
              {term?.term_end && <Badge variant="outline">Term ends {term.term_end}</Badge>}
              {probation?.status === "CONFIRMED" && <Badge variant="outline">Probation confirmed</Badge>}
              <Badge variant="outline">{`Profile ${filled} of ${total}`}</Badge>
              {viewOnly && <Badge variant="secondary">View only</Badge>}
            </div>
          </div>

          <dl className="grid gap-x-6 gap-y-2 border-t pt-3 sm:grid-cols-2 xl:grid-cols-3">
            {term && <Fact icon={Hash} label="Emp No" value={term.employee_no} />}
            {term && <Fact icon={Building2} label="Organization" value={term.organization_name} />}
            {term && <Fact icon={Users} label="Department" value={term.department_name} />}
            {term && <Fact icon={Briefcase} label="Designation" value={term.designation_name} />}
            {term && <Fact icon={CalendarDays} label="Since" value={longDate(term.term_start)} />}
            <Fact icon={Phone} label="Mobile" hideLabel value={profile.contact?.mobileNo} />
            <Fact icon={Mail} label="E-mail" hideLabel value={profile.contact?.email} />
          </dl>
        </div>

        <AtAGlance profile={profile} probation={probation} pending={pending} documentCount={documentCount} />
      </CardContent>
    </Card>
  );
}
