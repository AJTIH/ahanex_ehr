import { Award, Bell, Cake, CalendarClock, CircleCheck, ClipboardList, FileUp, FileWarning, Gauge, History, ListChecks, Pencil, Repeat, ShieldAlert, ShieldCheck, TriangleAlert, UserRoundCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { campusToday } from "@/features/employee/rules/termRules";
import { effectiveValidUntil, isExpired } from "@/features/profile/lib/list-rules";
import { profileCompleteness } from "./profile-header";

// The card on the right of the profile (like Quick links on the left): what needs attention for this person, worked out from data that exists
// today, and the places where tasks, notifications and performance will appear once those engines are built.

const DAY_MS = 86_400_000;
const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const shortDate = (day) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

// How far ahead a date counts as "coming up".
const SOON_DAYS = 30;
const REGISTRATION_SOON_DAYS = 60;

// The next time a date (a birth date, a joining date) comes round, on or after today: { date, years } where years is how many years it will be.
// 29 February falls on 28 February in a year that has none.
export function nextOccurrence(day, today) {
  const [originalYear, month, dayOfMonth] = String(day).split("-").map(Number);
  const [todayYear] = today.split("-").map(Number);
  const leap = (year) => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const make = (year) => `${year}-${String(month).padStart(2, "0")}-${String(month === 2 && dayOfMonth === 29 && !leap(year) ? 28 : dayOfMonth).padStart(2, "0")}`;
  let year = todayYear;
  if (make(year) < today) year += 1;
  return { date: make(year), years: year - originalYear };
}

const CELEBRATE_DAYS = 30;

// The alerts: [{ key, tone: "danger" | "warning" | "info", icon, text, anchor? }], most urgent first.
export function profileAlerts(profile, probation, today = campusToday()) {
  const alerts = [];
  const { term } = profile;

  if (probation?.status === "OVERDUE") {
    alerts.push({ key: "probation", tone: "danger", icon: ShieldAlert, text: `Probation ended ${plural(daysBetween(probation.endsOn, today), "day")} ago and is not confirmed yet` });
  } else if (probation?.status === "IN_PROGRESS") {
    const left = daysBetween(today, probation.endsOn);
    alerts.push({ key: "probation", tone: left <= SOON_DAYS ? "warning" : "info", icon: UserRoundCheck, text: left <= 0 ? "Probation ends today" : `Probation ends in ${plural(left, "day")} (${shortDate(probation.endsOn)})` });
  }

  if (term?.status === "ACTIVE" && term.term_end) {
    const left = daysBetween(today, term.term_end);
    if (left < 0) alerts.push({ key: "term", tone: "danger", icon: CalendarClock, text: `The term ended ${plural(-left, "day")} ago` });
    else if (left <= SOON_DAYS) alerts.push({ key: "term", tone: "warning", icon: CalendarClock, text: left === 0 ? "The term ends today" : `The term ends in ${plural(left, "day")} (${shortDate(term.term_end)})` });
  }

  for (const row of profile.registrations ?? []) {
    const validUntil = effectiveValidUntil(row);
    if (!row.isActive || !validUntil) continue;
    if (isExpired(validUntil, today)) alerts.push({ key: `registration-${row.id}`, tone: "danger", icon: FileWarning, text: `A registration expired on ${shortDate(validUntil)}`, anchor: "registrations" });
    else if (daysBetween(today, validUntil) <= REGISTRATION_SOON_DAYS) alerts.push({ key: `registration-${row.id}`, tone: "warning", icon: FileWarning, text: `A registration expires on ${shortDate(validUntil)}`, anchor: "registrations" });
  }

  const verification = profile.verification;
  if (verification?.required && verification.status !== "VERIFIED") {
    alerts.push({ key: "verification", tone: verification.status === "FAILED" ? "danger" : "warning", icon: ShieldCheck, text: verification.status === "FAILED" ? "Background verification failed" : "Background verification is pending", anchor: "verification" });
  }

  // Good news last: a birthday or a work anniversary in the next 30 days (the anniversary counts from the day the person first joined).
  if (/^\d{4}-\d{2}-\d{2}$/.test(profile.personal?.dateOfBirth ?? "")) {
    const birthday = nextOccurrence(profile.personal.dateOfBirth, today);
    const left = daysBetween(today, birthday.date);
    if (left <= CELEBRATE_DAYS) alerts.push({ key: "birthday", tone: "info", icon: Cake, text: left === 0 ? "Birthday today" : `Birthday in ${plural(left, "day")} (${shortDate(birthday.date)})`, anchor: "personal" });
  }
  if (term?.status === "ACTIVE" && /^\d{4}-\d{2}-\d{2}$/.test(term.employment_start ?? "")) {
    const anniversary = nextOccurrence(term.employment_start, today);
    const left = daysBetween(today, anniversary.date);
    if (anniversary.years >= 1 && left <= CELEBRATE_DAYS) {
      alerts.push({ key: "anniversary", tone: "info", icon: Award, text: left === 0 ? `Work anniversary today: ${plural(anniversary.years, "year")}` : `Work anniversary in ${plural(left, "day")}: ${plural(anniversary.years, "year")}` });
    }
  }

  const { filled, total } = profileCompleteness(profile);
  if (filled < total) alerts.push({ key: "missing", tone: "info", icon: ClipboardList, text: `${plural(total - filled, "key detail")} still missing from the profile`, anchor: "personal" });
  return alerts;
}

// "Profile: personal details saved" -> "Personal details saved". The audit summary names the section, never a value.
export function changeLabel(summary) {
  const text = String(summary ?? "").replace(/^Profile:?\s*/i, "").trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : "Profile changed";
}

// "just now", "5 min ago", "3 h ago", "2 days ago", or the date for anything older than a month.
export function timeAgo(iso, now = Date.now()) {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return "";
  const minutes = Math.max(0, Math.round((now - then) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days} ${days === 1 ? "day" : "days"} ago`;
  return new Date(then).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

// The quick actions: the screens where the next step for this person is done. Each one needs the right to do it AND a reason to show:
//   Confirm probation  a probation that is running or past its end date, and the probation Edit right
//   Start renewal      an active term that ends within 60 days (or already has), and the renewal Edit right
//   Open the employee record   the employee Edit right
//   Upload a document  the documents card, for a viewer who may add documents
// can: { probationEdit, renewalEdit, employeeEdit, addDocument } (what the viewer's rights allow).
const RENEWAL_ACTION_DAYS = 60;
export function quickActions({ profile, probation, employeeId, can, today = campusToday() }) {
  const actions = [];
  if (can.probationEdit && (probation?.status === "IN_PROGRESS" || probation?.status === "OVERDUE")) {
    actions.push({ key: "probation", label: "Confirm probation", hint: "Review, extend or confirm", href: `/hr/employees/${employeeId}/edit#probation`, icon: UserRoundCheck });
  }
  const { term } = profile;
  if (can.renewalEdit && term?.status === "ACTIVE" && term.term_end && daysBetween(today, term.term_end) <= RENEWAL_ACTION_DAYS) {
    actions.push({ key: "renewal", label: "Start renewal", hint: "Open the renewals list", href: "/hr/renewals", icon: Repeat });
  }
  if (can.employeeEdit) actions.push({ key: "employee", label: "Open the employee record", hint: "Employment, category, placement", href: `/hr/employees/${employeeId}/edit`, icon: Pencil });
  if (can.addDocument) actions.push({ key: "document", label: "Upload a document", hint: "Certificate, letter, ID proof", href: "#documents", icon: FileUp });
  return actions;
}

const TONE = {
  danger: "bg-destructive/10 text-destructive",
  warning: "bg-warning/10 text-warning",
  info: "bg-primary/10 text-primary",
};

function Alert({ alert }) {
  const Icon = alert.icon;
  const body = (
    <>
      <span className={`flex size-8 shrink-0 items-center justify-center rounded-full ${TONE[alert.tone]}`}>
        <Icon className="size-4" aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1 text-sm leading-snug">{alert.text}</span>
    </>
  );
  return (
    <li>
      {alert.anchor ? (
        <a href={`#${alert.anchor}`} className="flex items-center gap-2.5 rounded-lg p-1.5 hover:bg-muted">
          {body}
        </a>
      ) : (
        <div className="flex items-center gap-2.5 p-1.5">{body}</div>
      )}
    </li>
  );
}

// The places for what is not built yet. They show no numbers: a number here would have to be invented.
const COMING = [
  { key: "tasks", icon: ListChecks, title: "Tasks", hint: "Daily, pending and overdue tasks" },
  { key: "notifications", icon: Bell, title: "Notifications", hint: "Employee and HR notices" },
  { key: "performance", icon: Gauge, title: "Monthly performance", hint: "Scorecard and appraisal" },
];

// Server component. profile: profileService.get(...); probation: probationService.get(...) result or null;
// changes: profileActivityService.recentChanges(...) ([{ id, summary, at, actor }], newest first);
// actions: quickActions(...) ([{ key, label, hint, href, icon }]).
export function ProfileActivityRail({ profile, probation = null, changes = [], actions = [], className = "", today = undefined }) {
  const alerts = profileAlerts(profile, probation, today);
  return (
    <aside aria-label="Activity" className={`flex flex-col gap-5 rounded-2xl bg-card p-4 shadow-sm ring-1 ring-foreground/10 ${className}`}>
      <section aria-labelledby="rail-attention" className="flex flex-col gap-2">
        <h2 id="rail-attention" className="px-1.5 font-heading text-sm font-semibold">Needs attention</h2>
        {alerts.length === 0 ? (
          <p className="flex items-center gap-2.5 rounded-lg p-1.5 text-sm text-muted-foreground">
            <CircleCheck className="size-5 shrink-0 text-success" aria-hidden="true" />
            Nothing needs attention.
          </p>
        ) : (
          <ul className="flex flex-col">
            {alerts.map((alert) => (
              <Alert key={alert.key} alert={alert} />
            ))}
          </ul>
        )}
      </section>

      {actions.length > 0 && (
        <section aria-labelledby="rail-actions" className="flex flex-col gap-2">
          <h2 id="rail-actions" className="px-1.5 font-heading text-sm font-semibold">Quick actions</h2>
          <ul className="flex flex-col gap-1.5">
            {actions.map(({ key, label, hint, href, icon: Icon }) => (
              <li key={key}>
                <Button asChild variant="outline" className="h-auto w-full justify-start gap-2.5 rounded-xl px-2.5 py-2 text-left">
                  <a href={href}>
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                      <Icon className="size-4" aria-hidden="true" />
                    </span>
                    <span className="flex min-w-0 flex-col">
                      <span className="text-sm font-medium">{label}</span>
                      <span className="text-xs font-normal text-muted-foreground">{hint}</span>
                    </span>
                  </a>
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="rail-changes" className="flex flex-col gap-2">
        <h2 id="rail-changes" className="flex items-center gap-1.5 px-1.5 font-heading text-sm font-semibold">
          <History className="size-3.5 text-muted-foreground" aria-hidden="true" />
          Recent changes
        </h2>
        {changes.length === 0 ? (
          <p className="px-1.5 text-sm text-muted-foreground">No changes recorded yet.</p>
        ) : (
          <ol className="flex flex-col gap-2.5 border-l pl-3 ml-2.5">
            {changes.map((change) => (
              <li key={change.id} className="flex flex-col">
                <span className="text-sm leading-snug">{changeLabel(change.summary)}</span>
                <span className="text-xs text-muted-foreground">
                  {change.actor} · {timeAgo(change.at)}
                </span>
              </li>
            ))}
          </ol>
        )}
      </section>

      <section aria-labelledby="rail-coming" className="flex flex-col gap-2">
        <h2 id="rail-coming" className="flex items-center gap-1.5 px-1.5 font-heading text-sm font-semibold">
          <TriangleAlert className="size-3.5 text-muted-foreground" aria-hidden="true" />
          Coming with the task engine
        </h2>
        <ul className="flex flex-col gap-1.5">
          {COMING.map(({ key, icon: Icon, title, hint }) => (
            <li key={key} className="flex items-center gap-2.5 rounded-lg border border-dashed p-2">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
                <Icon className="size-4" aria-hidden="true" />
              </span>
              <span className="flex min-w-0 flex-col">
                <span className="text-sm font-medium">{title}</span>
                <span className="text-xs text-muted-foreground">{hint}</span>
              </span>
            </li>
          ))}
        </ul>
      </section>
    </aside>
  );
}
