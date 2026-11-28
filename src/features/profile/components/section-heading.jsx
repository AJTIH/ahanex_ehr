import { Briefcase, CalendarDays, FileBadge, FolderOpen, GraduationCap, Landmark, Languages, MapPin, ShieldCheck, UserRound, Users, BadgeCheck } from "lucide-react";
import { CardDescription, CardTitle } from "@/components/ui/card";

// One icon per profile card, keyed by the card's anchor id, so every section reads the same way: a tinted icon tile, a title, one line of help.
const ICONS = {
  personal: UserRound,
  contact: MapPin,
  languages: Languages,
  verification: ShieldCheck,
  statutory: FileBadge,
  bank: Landmark,
  relatives: Users,
  qualifications: GraduationCap,
  registrations: BadgeCheck,
  experience: Briefcase,
  documents: FolderOpen,
  leave: CalendarDays,
};

// A soft tint per card (palette tokens only), so a long page is easy to scan.
const TINTS = {
  personal: "bg-primary/10 text-primary",
  contact: "bg-info/10 text-info",
  languages: "bg-success/10 text-success",
  verification: "bg-warning/10 text-warning",
  statutory: "bg-primary/10 text-primary",
  bank: "bg-success/10 text-success",
  relatives: "bg-info/10 text-info",
  qualifications: "bg-warning/10 text-warning",
  registrations: "bg-primary/10 text-primary",
  experience: "bg-info/10 text-info",
  documents: "bg-success/10 text-success",
  leave: "bg-info/10 text-info",
};

export function SectionIcon({ id, className = "size-5" }) {
  const Icon = ICONS[id] ?? UserRound;
  return <Icon className={className} aria-hidden="true" />;
}

// The title block of a profile card. `id` is the card's anchor id: the title is `${id}-title`, which the card's region is labelled by.
export function SectionHeading({ id, title, description }) {
  return (
    <div className="flex min-w-0 items-start gap-3">
      <span className={`flex size-11 shrink-0 items-center justify-center rounded-2xl ${TINTS[id] ?? TINTS.personal}`}>
        <SectionIcon id={id} />
      </span>
      <div className="flex min-w-0 flex-col gap-0.5">
        <CardTitle id={`${id}-title`} className="font-heading text-base leading-tight font-semibold">{title}</CardTitle>
        {description && <CardDescription className="text-sm">{description}</CardDescription>}
      </div>
    </div>
  );
}
